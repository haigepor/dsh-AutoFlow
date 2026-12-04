/** Direct-crop recovery completes verified foliage and corrects prop-contaminated original bounds without image generation. */
import assert from 'node:assert/strict'
import test from 'node:test'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import sharp from 'sharp'
import { z } from 'zod'
import { Context } from '@deepseek-ai/cordis'
import LlmRuntime, { type ImageGenerationRequest, type ImageGenerationTask, type ImageGenerationTaskId } from '@deepseek-ai/dsh-llm'
import { brandString } from '@deepseek-ai/dsh-brand'
import LocalAttachmentStore from '../../../../packages/attachment/attachment-local/src/index.ts'
import { wallpaperFramingObservationSchema, wallpaperPlanSchema, wallpaperSettingsSchema, wallpaperStateSchema, wallpaperVerdict } from '../src/shared/wallpaper.ts'
import { applyWallpaperFramingInspection, wallpaperFramingInspectionSchema, wallpaperVerifiedPeripheralEdges } from '../src/shared/wallpaper-framing.ts'
import { fitWallpaperPlacement, wallpaperGeometry, wallpaperPositionedLayout, wallpaperSourceContinuationTargets, WallpaperFramingConflictError } from '../src/shared/wallpaper-geometry.ts'
import { resolveWallpaperProcessing } from '../src/shared/wallpaper-policy.ts'
import { applyWallpaperSourceOutline, wallpaperSourceEdgeEvidence, wallpaperSourceOutlineTargets } from '../src/host/wallpaper-source-edges.ts'
import { applyWallpaperSourceReview } from '../src/host/wallpaper-review.ts'
import { renderWallpaper } from '../src/media/wallpaper-render.ts'
import { wallpaperRepairMask, wallpaperSourceRepairNeeded } from '../src/media/wallpaper-repair.ts'
import { wallpaperSourceContinuationInstructions } from '../src/media/wallpaper-generation.ts'
import { dataOf } from '../src/host/runtime.ts'
import { serviceFixture } from './helpers/service-fixture.ts'
import { wallpaperFixtureResponse } from './helpers/wallpaper-response.ts'
import { wallpaperDecisionSettingsSchema } from '../src/shared/wallpaper-decision.ts'

const expected = z.object({ sourceCalibration: z.object({ confirmed: z.literal('passed'), unresolved: z.literal('needs-review'), requests: z.number(), unknownRequests: z.number(), subpixelRequests: z.number(), generated: z.boolean() }), foliageCompletion: z.object({ reservePixels: z.number(), editableAlpha: z.number(), healthyAlpha: z.number() }), lipstick: z.object({ top: z.number(), bottom: z.number(), accepted: z.literal('pass'), shrunken: z.literal('reject') }), framingWorkflow: z.object({ verifiedCutRequests: z.number(), originalTop: z.number(), generated: z.boolean(), positionedGeneration: z.object({ version: z.literal('wallpaper-edit-input-v10'), masked: z.boolean(), status: z.literal('passed') }) }) })
  .parse(JSON.parse(await readFile(new URL('./expected/wallpaper-direct-subject-recovery.json', import.meta.url), 'utf8')))

const source = { width: 1845, height: 3280 }
const settings = wallpaperSettingsSchema.parse({ repairPolicy: {}, sourceFrameRepair: { enabled: true, marginPixels: 128 }, compositionPolicy: { version: 'category-aware-v2' }, processing: resolveWallpaperProcessing(),
  sourceIntentPolicy: { version: 'source-intent-v2', alignment: 'subject-fill-v1', wholeSubjectSafety: 'extrema-v3', peripheralFrameAdaptation: 'verified-v4', fill: { relativeLayout: {} } },
})
const visible = { framing: 'whole', visibility: 'visible', preserve: ['Retain all visible intrinsic parts.'], relationships: [] }
const roseRect = { x: 0.08, y: 0, width: 0.92, height: 0.48 }
const roses = wallpaperFramingObservationSchema.parse({ version: 1, imageVersionId: 'roses', mode: 'single', subject: 'Orange roses with attached foliage', evidence: 'The flowers and main stems are intact; only peripheral foliage meets the top and right source frame.',
  priorities: [], anchors: [], truncations: ['Peripheral foliage crosses the top and right frame.'], uncertainties: [], regions: [{ entityId: 'roses', name: 'Roses', role: 'subject', rect: roseRect, safetyClass: 'general' }],
  objectRoles: [{ entityId: 'roses', name: 'Roses', role: 'primary', rect: roseRect, safetyClass: 'general', sourceEdges: ['top', 'right'], evidence: 'Flowers and their attached stems and leaves form one primary.', sourceIntent: { ...visible, visibility: 'frame-cropped' } }],
  sourceMedium: 'photograph', reason: 'Preserve flowers and extend only verified outer foliage.', editPrompt: 'Preserve every healthy flower; naturally continue verified outer leaves.',
})
const crops = [{ imageVersionId: 'top-native', sourceRect: { x: 0, y: 0, width: 1, height: 0.5 } }, { imageVersionId: 'right-native', sourceRect: { x: 0.5, y: 0, width: 0.5, height: 0.5 } }]
const finding = { entityId: 'roses', rect: roseRect, sourceEdges: ['top', 'right'], layoutFocus: { x: 0.18, y: 0.2, width: 0.65, height: 0.27 }, evidenceImageVersionIds: ['top-native', 'right-native'], reason: 'Both native frame views show only attached noncritical foliage at the cuts.',
  frameEdgeAssessments: [{ edge: 'top', kind: 'peripheral', detail: 'foliage-tip', cropImageVersionId: 'top-native' }, { edge: 'right', kind: 'peripheral', detail: 'foliage-tip', cropImageVersionId: 'right-native' }],
}

test('new source inspection defaults do not rewrite an explicitly frozen V1 policy', () => {
  assert.equal(resolveWallpaperProcessing().sourceInspection?.version, 'risk-guided-v2')
  const frozen = { version: 'risk-guided-v1' as const, edgeMarginPixels: 96 }
  assert.deepEqual(resolveWallpaperProcessing({ sourceInspection: frozen }).sourceInspection, frozen)
  assert.deepEqual(wallpaperSettingsSchema.parse({ processing: { sourceInspection: frozen } }).processing?.sourceInspection, frozen)
})

test('a locally verified rose edge is placed below the hard top with completion room and an editable foliage strip', async () => {
  const before = structuredClone(roses)
  const inspected = wallpaperFramingInspectionSchema(roses, crops.map(crop => crop.imageVersionId), 'verified-v4', crops).parse({ version: 'wallpaper-source-framing-v1', imageVersionId: 'roses', result: 'confirmed', reason: 'Native evidence confirms peripheral cuts.', findings: [finding] })
  const observed = applyWallpaperFramingInspection(roses, inspected.findings, 'verified-v4', crops)
  const adaptations = wallpaperVerifiedPeripheralEdges(observed, inspected.findings, crops)
  assert.throws(() => fitWallpaperPlacement(source, observed, settings, 'subject-first-v2', [], settings.sourceIntentPolicy), WallpaperFramingConflictError)
  const placement = fitWallpaperPlacement(source, observed, settings, 'subject-first-v2', [], settings.sourceIntentPolicy, adaptations)
  const plan = wallpaperPlanSchema.parse({ ...observed, placement })
  assert.ok(placement.adaptedSourceEdges?.some(edge => edge.entityId === 'roses' && edge.edge === 'top' && edge.detail === 'foliage-tip'))
  assert.ok(placement.top >= settings.safe.top + expected.foliageCompletion.reservePixels, JSON.stringify(placement))
  assert.deepEqual(wallpaperGeometry(source, plan, settings, settings.sourceIntentPolicy).checks, [])
  assert.equal(wallpaperSourceRepairNeeded(plan, settings), true)
  const targets = wallpaperSourceContinuationTargets(plan, settings, source, settings.sourceIntentPolicy)
  assert.ok(targets.some(target => target.entityId === 'roses' && target.edge === 'top' && target.disposition === 'interior'))
  assert.ok(wallpaperSourceContinuationInstructions(targets).includes('枝叶末端'))
  const original = await sharp({ create: { ...source, channels: 3, background: '#b97540' } }).png().toBuffer()
  const rendered = await renderWallpaper(original, plan, settings, undefined, 'generated-canvas-v1', settings.sourceIntentPolicy)
  const mask = await wallpaperRepairMask(rendered.mask, plan, settings, [], source)
  const pixels = await sharp(mask).ensureAlpha().raw().toBuffer({ resolveWithObject: true })
  const alpha = (x: number, y: number) => pixels.data[(Math.floor(y) * pixels.info.width + Math.floor(x)) * pixels.info.channels + pixels.info.channels - 1]
  const width = Math.round(source.width * placement.scale), height = Math.round(source.height * placement.scale)
  assert.equal(alpha(placement.left + width * 0.5, placement.top + 2), expected.foliageCompletion.editableAlpha)
  assert.equal(alpha(placement.left + width * 0.5, placement.top + height * 0.35), expected.foliageCompletion.healthyAlpha)
  const closeCore = wallpaperPlanSchema.parse({ ...plan, objectRoles: plan.objectRoles?.map(object => ({ ...object, sourceIntent: { ...object.sourceIntent, layoutFocus: { x: 0.18, y: 0.02, width: 0.65, height: 0.45 } } })) })
  const closeAlpha = await sharp(await wallpaperRepairMask(rendered.mask, closeCore, settings, [], source)).extractChannel('alpha').raw().toBuffer()
  assert.equal(closeAlpha[Math.floor(placement.top + height * 0.03) * settings.width + Math.floor(placement.left + width * 0.5)], 255)
  const preserve = wallpaperSettingsSchema.parse({ ...settings, repairPolicy: { ...settings.repairPolicy, mode: 'preserve' } })
  assert.equal(wallpaperSourceRepairNeeded(plan, preserve), false)
  assert.deepEqual(await wallpaperRepairMask(rendered.mask, plan, preserve, [], source), rendered.mask)
  assert.deepEqual(roses, before)
})

test('verified foliage releases choose a centered bouquet instead of the first feasible right-anchored canvas', () => {
  const observed = wallpaperFramingObservationSchema.parse({ ...roses,
    objectRoles: roses.objectRoles.map(object => ({ ...object, rect: { x: 0, y: 0, width: 1, height: 0.555 }, sourceEdges: ['left', 'top', 'right'], sourceIntent: { ...object.sourceIntent, framing: 'partial', layoutFocus: { x: 0.16, y: 0.18, width: 0.7, height: 0.3 } } })),
    regions: [{ entityId: 'roses', name: 'Roses', role: 'subject', safetyClass: 'general', rect: { x: 0, y: 0, width: 1, height: 0.555 } }],
  })
  const adaptations = (['left', 'top', 'right'] as const).map(edge => ({ entityId: 'roses', edge, detail: 'foliage-tip' as const }))
  const placement = fitWallpaperPlacement(source, observed, settings, 'subject-first-v2', [], settings.sourceIntentPolicy, adaptations)
  const width = Math.round(source.width * placement.scale), height = Math.round(source.height * placement.scale)
  assert.ok(Math.abs(placement.left + 0.51 * width - (settings.safe.left + settings.safe.width / 2)) <= 1)
  assert.ok(placement.top >= settings.safe.top + 256, 'Foliage continuation preserves generous top clearance below the clock')
  assert.ok(Math.abs(placement.top + 0.33 * height - (settings.safe.top + settings.safe.height / 2)) <= 160)
  assert.deepEqual(placement.adaptedSourceEdges?.map(row => row.edge).sort(), ['left', 'right', 'top'])
  const anchored = fitWallpaperPlacement(source, observed, settings, 'subject-first-v2', [], settings.sourceIntentPolicy, adaptations.filter(row => row.edge !== 'right'))
  assert.ok(placement.scale >= anchored.scale * 0.9, 'Centering retains the minimum permitted subject scale')
})

test('uncited or critical rose contacts cannot acquire foliage completion authorization', () => {
  const schema = wallpaperFramingInspectionSchema(roses, crops.map(crop => crop.imageVersionId), 'verified-v4', crops)
  const raw = { version: 'wallpaper-source-framing-v1', imageVersionId: 'roses', result: 'confirmed', reason: 'Source review.', findings: [finding] }
  assert.equal(schema.safeParse({ ...raw, findings: [{ ...finding, evidenceImageVersionIds: ['right-native'] }] }).success, false)
  const car = wallpaperFramingObservationSchema.parse({ ...roses, objectRoles: roses.objectRoles.map(object => ({ ...object, safetyClass: 'automobile' })) })
  assert.equal(wallpaperFramingInspectionSchema(car, crops.map(crop => crop.imageVersionId), 'verified-v4', crops).safeParse(raw).success, false)
  assert.throws(() => fitWallpaperPlacement(source, roses, settings, 'subject-first-v2', [], settings.sourceIntentPolicy), WallpaperFramingConflictError)
})

for (const captureGeneration of [false, true]) test('direct crop carries verified foliage through ' + (captureGeneration ? 'positioned generation admission' : 'outline admission'), async t => {
  const f = await serviceFixture(undefined, { maxVisionCalls: 8 }); t.after(() => f.cleanup())
  const requests: ImageGenerationRequest[] = []
  if (captureGeneration) {
    const context = new Context(), llm = new LlmRuntime(context)
    const attachments = new LocalAttachmentStore(context, { dshHome: f.root }), tasks = new Map<string, ImageGenerationTask>()
    t.after(() => context.fiber.dispose())
    f.host.llm = llm; f.host.attachments = attachments
    llm.getImageGeneration = async handle => {
      const task = tasks.get(handle.id)
      if (!task) throw Object.assign(new Error('No isolated saved receipt'), { code: 'IMAGE_GENERATION_NOT_FOUND' })
      return task
    }
    llm.startImageGeneration = async request => {
      requests.push(request)
      const bytes = await sharp({ create: { ...source, channels: 3, background: '#b97540' } }).png().toBuffer()
      const original = await attachments.saveFile({ data: bytes, name: 'isolated-foliage-output.png' })
      const [preview] = await attachments.saveImages([{ data: bytes, mediaType: 'image/png' }]); assert.ok(preview)
      const task: ImageGenerationTask = { id: request.id, provider: request.provider, model: request.model, taskId: brandString<ImageGenerationTaskId>('isolated-foliage-output'), state: 'succeeded', images: [{ original, preview }] }
      tasks.set(request.id, task)
      return task
    }
    f.service.config.wallpaper.imageProvider = 'isolated-foliage-capture'; f.service.config.wallpaper.imageModel = 'fixture'
    context.effect(() => llm.registerImageProvider('isolated-foliage-capture', {
      listModels: async () => [{ id: 'fixture', name: 'Isolated foliage' }],
      async generate() { throw new Error('The fixture supplies explicit startImageGeneration receipts.') },
    }))
  }
  f.service.config.wallpaper.sourceIntentPolicy = settings.sourceIntentPolicy
  f.service.config.wallpaper.processing = resolveWallpaperProcessing()
  f.service.config.wallpaper.repairPolicy = settings.repairPolicy
  f.service.config.wallpaper.sourceFrameRepair = settings.sourceFrameRepair
  f.service.config.wallpaper.maxEditsPerImage = captureGeneration ? 1 : 0
  await f.service.initialize()
  const path = join(f.root, 'roses.png')
  await writeFile(path, await sharp({ create: { ...source, channels: 3, background: '#b97540' } }).png().toBuffer())
  const requestedEdges: string[] = []
  f.http.request = async (_url, request) => {
    const envelope = z.object({ messages: z.array(z.object({ role: z.string(), content: z.union([z.string(), z.array(z.object({ text: z.string().optional() }).passthrough())]) })) }).parse(JSON.parse(Buffer.from(request.body ?? []).toString('utf8')))
    const content = envelope.messages.find(message => message.role === 'user')?.content
    assert.ok(Array.isArray(content)); const first = content[0]; assert.ok(first?.text)
    const descriptor = z.object({ outputSchema: z.object({ properties: z.record(z.string(), z.unknown()), required: z.array(z.string()).optional(), $defs: z.record(z.string(), z.unknown()).optional() }), input: z.object({ requestId: z.string(), images: z.array(z.object({ imageVersionId: z.string(), role: z.string() })), usage: z.unknown() }) }).parse(JSON.parse(first.text))
    const original = descriptor.input.images.find(image => image.role === 'wallpaper-original'); assert.ok(original)
    const serviceRect = { ...roseRect, width: 0.82 }
    const observation = { ...roses, imageVersionId: original.imageVersionId,
      objectRoles: roses.objectRoles.map(object => ({ ...object, rect: serviceRect, sourceEdges: ['top'] })),
      regions: roses.regions.map(region => ({ ...region, rect: serviceRect })),
    }
    let output: unknown
    if (descriptor.outputSchema.properties.protocol) {
      const actual = descriptor.input.images.find(image => image.role === 'actual-wallpaper'); assert.ok(actual)
      const run = f.repository.list('run').find(row => descriptor.input.requestId.startsWith(row.id + ':')); assert.ok(run)
      const attempt = wallpaperStateSchema.parse(dataOf(run).checkpoint.wallpaper).items[0]?.attempts[0]; assert.ok(attempt)
      const geometry = wallpaperGeometry(source, attempt.plan, f.service.config.wallpaper, settings.sourceIntentPolicy)
      const retained = { result: 'satisfied', reason: 'Isolated evidence confirms the authorized foliage and all original flowers.' }
      output = { reviewVersion: 'wallpaper-review-source-v4', protocol: 'practical-v2', sourceImageVersionId: original.imageVersionId, outputImageVersionId: actual.imageVersionId, mode: 'single', subject: 'Roses',
        actualLayout: { imageVersionId: actual.imageVersionId, regions: [{ entityId: 'roses', name: 'Roses', role: 'subject', scope: 'core', rect: { x: (geometry.left + serviceRect.x * geometry.width) / f.service.config.wallpaper.width, y: geometry.top / f.service.config.wallpaper.height, width: serviceRect.width * geometry.width / f.service.config.wallpaper.width, height: serviceRect.height * geometry.height / f.service.config.wallpaper.height } }] },
        defects: [], uncertainties: [], sourcePreservation: [{ entityId: 'roses', framing: retained, appearance: retained, relationships: retained }], sourceStyle: retained,
        sourceMeasurements: { sourceImageVersionId: original.imageVersionId, measurements: [{ entityId: 'roses', result: 'measured', rect: serviceRect, reason: 'Original visible flowers and attached foliage.' }] } }
    } else if (descriptor.outputSchema.properties.findings) {
      const usage = z.object({ edgeCrops: z.array(z.object({ imageVersionId: z.string(), frameEdges: z.array(z.string()) })) }).parse(descriptor.input.usage)
      const top = usage.edgeCrops.find(crop => crop.frameEdges.includes('top'))
      assert.ok(top)
      output = { version: 'wallpaper-source-framing-v1', imageVersionId: original.imageVersionId, result: 'confirmed', reason: 'The native frame crops confirm noncritical foliage contacts.', findings: [{ ...finding,
        rect: serviceRect, sourceEdges: ['top'], sourceVisibility: 'frame-cropped', evidenceImageVersionIds: [top.imageVersionId], frameEdgeAssessments: finding.frameEdgeAssessments.filter(edge => edge.edge === 'top').map(edge => ({ ...edge, cropImageVersionId: top.imageVersionId })),
      }] }
    } else if (descriptor.outputSchema.properties.measurements) {
      const targets = z.array(z.object({ cropImageVersionId: z.string(), edge: z.string() })).parse(JSON.parse(z.object({ description: z.string() }).parse(descriptor.outputSchema.properties.measurements).description))
      requestedEdges.push(...targets.map(target => target.edge))
      const normal = z.object({ measurements: z.record(z.string(), z.record(z.string(), z.unknown())) }).parse(wallpaperFixtureResponse(descriptor, observation, f.repository.list('imageVersion')))
      output = { measurements: Object.fromEntries(Object.entries(normal.measurements).map(([key, row]) => [key, row.edge === 'top'
        ? { entityId: row.entityId, cropImageVersionId: row.cropImageVersionId, edge: 'top', status: 'measured', coordinate: 0, part: 'The attached leaf reaches the real original top frame.' } : row])) }
    } else output = wallpaperFixtureResponse(descriptor, observation)
    output = wallpaperFixtureResponse(descriptor, output, f.repository.list('imageVersion'))
    return { status: 200, headers: { 'content-type': 'application/json' }, bytes: Buffer.from(JSON.stringify({ choices: [{ message: { content: JSON.stringify(output) }, finish_reason: 'stop' }] })) }
  }
  const { runId } = z.object({ runId: z.string() }).parse(await f.action('direct-crop-start', { operationId: 'verified-foliage-workflow', name: 'Verified foliage workflow', source: { kind: 'local', files: [{ path, name: 'roses.png' }] } }))
  await f.jobs.drain()
  const state = wallpaperStateSchema.parse(dataOf(f.domain.require('run', runId)).checkpoint.wallpaper), item = state.items[0]; assert.ok(item)
  assert.equal(item.framingConflict?.resolution, 'cleared', JSON.stringify({ item, requestedEdges, diagnostics: f.repository.list('request').map(row => z.object({ diagnostics: z.unknown().optional() }).parse(row.data).diagnostics) }))
  assert.equal(requestedEdges.filter(edge => edge === 'top').length, expected.framingWorkflow.verifiedCutRequests)
  const attempt = item.attempts[0]; assert.ok(attempt)
  assert.deepEqual(attempt.checks, [])
  assert.equal(attempt.generation !== undefined, captureGeneration || expected.framingWorkflow.generated)
  assert.equal(attempt.plan.objectRoles?.find(object => object.entityId === 'roses')?.rect.y, expected.framingWorkflow.originalTop)
  if (captureGeneration) {
    assert.equal(requests.length, 1, JSON.stringify({ status: item.status, reason: item.reason, errorCode: item.errorCode, input: attempt.generationInput, needsOutpaint: attempt.needsOutpaint }))
    const request = requests[0]; assert.ok(request)
    assert.equal(attempt.generationInput?.version, expected.framingWorkflow.positionedGeneration.version)
    assert.equal(attempt.generationInput?.references[0]?.role, 'canvas')
    assert.equal(!!request.mask, expected.framingWorkflow.positionedGeneration.masked)
    assert.ok(request.mask)
    assert.equal(attempt.generationInput?.mask?.attachmentId, request.mask.attachmentId)
    assert.match(request.prompt, /roses/)
    assert.equal(item.status, expected.framingWorkflow.positionedGeneration.status, JSON.stringify({ status: item.status, reason: item.reason, review: attempt.review }))
  }
})

const lipsticks = wallpaperPlanSchema.parse({ version: 1, imageVersionId: 'makeup', mode: 'group', subject: 'Two lipsticks', evidence: 'The powder brush is an independent foreground prop.', priorities: [], anchors: [], truncations: [], uncertainties: [], placement: { scale: 0.979720471362017, left: -16, top: 417 }, reason: 'Preserve the two lipsticks.',
  objectRoles: [
    { entityId: 'red', name: 'Red lipstick', role: 'primary', rect: { x: 0.354, y: 0.363, width: 0.199, height: 0.37 }, safetyClass: 'general', sourceEdges: [], sourceIntent: visible, evidence: 'Red tube.' },
    { entityId: 'black', name: 'Black lipstick', role: 'primary', rect: { x: 0.513, y: 0.199, width: 0.171, height: 0.375 }, safetyClass: 'general', sourceEdges: [], sourceIntent: visible, evidence: 'Black tube with a gold collar.' },
    { entityId: 'brush', name: 'Powder brush', role: 'supporting', rect: { x: 0.6, y: 0.41, width: 0.4, height: 0.34 }, safetyClass: 'general', sourceEdges: ['right'], sourceIntent: { ...visible, visibility: 'frame-cropped' }, evidence: 'Separate diagonally placed brush.' },
  ], regions: [{ entityId: 'red', name: 'Red lipstick', role: 'subject', rect: { x: 0.354, y: 0.363, width: 0.199, height: 0.37 }, safetyClass: 'general' }, { entityId: 'black', name: 'Black lipstick', role: 'subject', rect: { x: 0.513, y: 0.199, width: 0.171, height: 0.375 }, safetyClass: 'general' }],
})

function edgeEvidence(targets: ReturnType<typeof wallpaperSourceOutlineTargets>, positions: readonly number[]) {
  const input = { requestId: 'lipstick-edges', taskBrief: 'Measure the named connected tube; exclude the separate powder brush.', rules: [], images: [
    { imageVersionId: 'makeup', role: 'wallpaper-original', digest: 'source', mime: 'image/png', bytes: new Uint8Array() },
    ...targets.map((_target, index) => ({ imageVersionId: `native-${index}`, role: 'wallpaper-original-detail-only', digest: `crop-${index}`, mime: 'image/png', bytes: new Uint8Array() })),
  ], usage: { imageRepresentations: targets.map((target, index) => ({ imageVersionId: `native-${index}`, sourceImageVersionId: 'makeup', sourceRect: target.rect })) } }
  const evidence = wallpaperSourceEdgeEvidence(input, targets, targets.map((_target, index) => index))
  const output = evidence.schema.parse({ measurements: targets.map((target, index) => {
    const position = positions[index]; assert.ok(position !== undefined)
    const horizontal = target.edge === 'left' || target.edge === 'right'
    return { ...(target.cropBoundary !== undefined ? { entityId: target.entityId } : {}), cropImageVersionId: `native-${index}`, edge: target.edge, status: 'measured', coordinate: (position - (horizontal ? target.rect.x : target.rect.y)) / (horizontal ? target.rect.width : target.rect.height), part: 'Visible lipstick tube endpoint' }
  }) })
  return { bindings: evidence.bindings, measurements: output.measurements }
}

test('a brush-contaminated black lipstick endpoint is remeasured and the corrected source scale passes instead of remaining unknown', () => {
  const targets = wallpaperSourceOutlineTargets(lipsticks, true, { source, marginPixels: 96 }).filter(target => target.entityId === 'black' && (target.edge === 'top' || target.edge === 'bottom'))
  assert.ok(targets.every(target => target.rect.width < 0.3))
  const measured = edgeEvidence(targets, [0.2238933, 0.6554756])
  const first = applyWallpaperSourceOutline(lipsticks, targets, measured, undefined, 'risk-guided-v2')
  // Minor 6.6% inward top refinement settles directly; brush-overlapping bottom expansion still triggers corroboration.
  assert.deepEqual(first.disputes.map(target => target.edge), ['bottom'])
  assert.deepEqual(first.plan, lipsticks)
  assert.deepEqual(first.unresolved, targets)
  const corrected = applyWallpaperSourceOutline(lipsticks, targets, measured, edgeEvidence(first.disputes, [expected.lipstick.bottom]), 'risk-guided-v2')
  assert.deepEqual(corrected.unresolved, [])
  const black = corrected.plan.objectRoles?.find(object => object.entityId === 'black'); assert.ok(black)
  assert.ok(Math.abs(black.rect.y - 0.2238933) < 1e-6)
  assert.ok(Math.abs(black.rect.y + black.rect.height - expected.lipstick.bottom) < 1e-12)
  const policy = settings.sourceIntentPolicy; assert.ok(policy)
  const sourceLayout = { ...policy, expectedSubjects: wallpaperPositionedLayout(corrected.plan, source, settings, policy).positionedRegions.map(region => {
    assert.ok(region.entityId)
    return { entityId: region.entityId, rect: region.rect, wholeRect: region.rect }
  }) }
  const retained = { result: 'satisfied', reason: 'Original visible structure and material remain present.' }
  const measuredObjects = corrected.plan.objectRoles; assert.ok(measuredObjects)
  const sourceMeasurements = { sourceImageVersionId: 'makeup', measurements: measuredObjects.filter(object => object.role === 'primary').map(object => ({ entityId: object.entityId, result: 'measured' as const, rect: object.rect, reason: 'Independently measured visible tube; exclude the separate brush.' })) }
  const review = { reviewVersion: 'wallpaper-review-source-v4', protocol: 'practical-v2', sourceImageVersionId: 'makeup', outputImageVersionId: 'actual-output', mode: 'group', subject: 'Two original lipsticks.',
    actualLayout: { regions: [{ entityId: 'red', name: 'Red lipstick', role: 'subject', scope: 'core', rect: { x: 0.338, y: 0.484, width: 0.187, height: 0.325 } }, { entityId: 'black', name: 'Black lipstick', role: 'subject', scope: 'core', rect: { x: 0.494, y: 0.333, width: 0.167, height: 0.338 } }] },
    defects: [], uncertainties: [], sourcePreservation: ['red', 'black'].map(entityId => ({ entityId, framing: retained, appearance: retained, relationships: retained })), sourceStyle: retained, sourceMeasurements }
  const accepted = applyWallpaperSourceReview(review, false, settings, sourceLayout, undefined, { sourceImageVersionId: 'makeup', sourceGeometry: source, placement: lipsticks.placement, objectRoles: corrected.plan.objectRoles })
  assert.equal(wallpaperVerdict(accepted), expected.lipstick.accepted)
  const unresolvedSource = { ...review, sourceMeasurements: { sourceImageVersionId: 'makeup', measurements: sourceMeasurements.measurements.map(row => ({ entityId: row.entityId, result: 'unknown', reason: 'The repeated full-image view does not establish a tighter endpoint.' })) } }
  const reused = applyWallpaperSourceReview(unresolvedSource, false, settings, sourceLayout, undefined, { sourceImageVersionId: 'makeup', sourceGeometry: source, placement: lipsticks.placement, objectRoles: corrected.plan.objectRoles, verifiedSourceMeasurements: sourceMeasurements })
  assert.equal(wallpaperVerdict(reused), expected.lipstick.accepted)
  assert.ok('practicalReview' in reused)
  assert.equal(reused.practicalReview?.sourceMeasurementStatus, 'calibrated')
  assert.deepEqual(reused.practicalReview?.sourceMeasurements, sourceMeasurements)

  assert.ok('layoutChecks' in accepted)
  assert.ok(!accepted.layoutChecks.includes('subject-too-small:Black lipstick'))
  const shrunk = structuredClone(review)
  const blackOutput = shrunk.actualLayout.regions[1]; assert.ok(blackOutput)
  blackOutput.rect.height *= 0.5
  assert.equal(wallpaperVerdict(applyWallpaperSourceReview(shrunk, false, settings, sourceLayout, undefined, { sourceImageVersionId: 'makeup', sourceGeometry: source, placement: lipsticks.placement, objectRoles: corrected.plan.objectRoles })), expected.lipstick.shrunken)
  const historical = applyWallpaperSourceOutline(lipsticks, targets, measured, undefined, 'risk-guided-v1')
  assert.ok((historical.plan.objectRoles?.find(object => object.entityId === 'black')?.rect.height ?? 0) > 0.45)
})

for (const scenario of ['measured', 'unknown', 'unresolved', 'subpixel', 'reuse'] as const) test('direct review independently verifies ' + scenario + ' source measurements before deciding comparison geometry', async t => {
  const unresolved = scenario === 'unresolved'
  const f = await serviceFixture(undefined, { maxVisionCalls: 16 }); t.after(() => f.cleanup())
  f.service.config.wallpaper.sourceIntentPolicy = settings.sourceIntentPolicy
  f.service.config.wallpaper.processing = resolveWallpaperProcessing({ sourcePreservation: false, detailReview: 'disabled-v1', ...(scenario === 'reuse' ? { sourceInspectionCoverage: 'full-strips-v1', sourceEdgeEvidenceReuse: 'confirmed-sides-v2' } : {}) })
  f.service.config.wallpaper.decision = wallpaperDecisionSettingsSchema.parse({ enabled: false })
  f.service.config.wallpaper.compositionPolicy = settings.compositionPolicy
  f.service.config.wallpaper.maxEditsPerImage = 0
  await f.service.initialize()
  const path = join(f.root, 'lipstick.png')
  await writeFile(path, await sharp({ create: { ...source, channels: 3, background: '#e598af' } }).png().toBuffer())
  const estimate = scenario === 'reuse' ? { x: 0.31, y: 0.5, width: 0.38, height: 0.2 } : { x: 0.35, y: 0.5, width: 0.3, height: 0.2 }
  const tight = scenario === 'reuse' ? estimate : scenario === 'subpixel' ? { ...estimate, height: estimate.height + 0.064 / source.height } : { x: 0.31, y: 0.5, width: 0.18, height: 0.2 }
  const calibrationCalls: string[] = []
  const initialEdges = new Set<string>(), calibrationEdges: string[] = []
  let runId = ''
  f.http.request = async (_url, request) => {
    const envelope = z.object({ messages: z.array(z.object({ role: z.string(), content: z.union([z.string(), z.array(z.object({ text: z.string().optional() }).passthrough())]) })) }).parse(JSON.parse(Buffer.from(request.body ?? []).toString('utf8')))
    const content = envelope.messages.find(message => message.role === 'user')?.content
    assert.ok(Array.isArray(content)); assert.ok(content[0]?.text)
    const descriptor = z.object({ outputSchema: z.object({ properties: z.record(z.string(), z.unknown()), required: z.array(z.string()).optional(), $defs: z.record(z.string(), z.unknown()).optional() }), input: z.object({ operation: z.string(), requestId: z.string(), images: z.array(z.object({ imageVersionId: z.string(), role: z.string() })), usage: z.unknown() }) }).parse(JSON.parse(content[0].text))
    const original = descriptor.input.images.find(image => image.role === 'wallpaper-original'); assert.ok(original)
    const calibrating = descriptor.input.requestId.includes(':source-calibration:')
    const rect = calibrating ? tight : estimate
    const observation = { ...roses, imageVersionId: original.imageVersionId, mode: 'single', truncations: [],
      regions: [{ entityId: 'lipstick', name: 'Lipstick', role: 'subject', rect, safetyClass: 'general' }],
      objectRoles: [{ entityId: 'lipstick', name: 'Lipstick', role: 'primary', evidence: 'A complete tube separate from all props.', rect, sourceEdges: [], safetyClass: 'general', sourceIntent: visible }],
    }
    let output: unknown = observation
    if (descriptor.outputSchema.properties.measurements) {
      if (calibrating) calibrationCalls.push(descriptor.input.requestId)
      const normal = z.object({ measurements: z.record(z.string(), z.record(z.string(), z.unknown())) }).parse(wallpaperFixtureResponse(descriptor, observation, f.repository.list('imageVersion')))
      if (scenario === 'reuse') for (const row of Object.values(normal.measurements)) {
        if (calibrating) calibrationEdges.push(String(row.edge))
        else if (row.status === 'measured') initialEdges.add(String(row.edge))
      }
      output = calibrating && unresolved ? { measurements: Object.fromEntries(Object.entries(normal.measurements).map(([key, row]) => [key, { entityId: row.entityId, cropImageVersionId: row.cropImageVersionId, edge: row.edge, status: 'unknown', reason: 'The tube endpoint cannot be distinguished from the reflection.', obstacle: { kind: 'ambiguous-owner', part: 'Lipstick tube endpoint', detail: 'The reflection pixels merge with the visible tube edge in this crop.' } }])) } : normal
    } else if (descriptor.input.operation === 'wallpaper-review') {
      const state = wallpaperStateSchema.parse(dataOf(f.domain.require('run', runId)).checkpoint.wallpaper)
      const attempt = state.items[0]?.attempts[0]; assert.ok(attempt)
      const final = descriptor.input.images.find(image => image.role === 'actual-wallpaper'); assert.ok(final)
      const width = Math.round(source.width * attempt.plan.placement.scale), height = Math.round(source.height * attempt.plan.placement.scale)
      const actual = { x: (attempt.plan.placement.left + tight.x * width) / f.service.config.wallpaper.width, y: (attempt.plan.placement.top + tight.y * height) / f.service.config.wallpaper.height, width: tight.width * width / f.service.config.wallpaper.width, height: tight.height * height / f.service.config.wallpaper.height }
      const retained = { result: 'satisfied', reason: 'The original visible tube and its relationships are retained.' }
      output = { reviewVersion: 'wallpaper-review-source-v4', protocol: 'practical-v2', sourceImageVersionId: original.imageVersionId, outputImageVersionId: final.imageVersionId, mode: 'single', subject: 'Lipstick',
        actualLayout: { imageVersionId: final.imageVersionId, regions: [{ entityId: 'lipstick', name: 'Lipstick', role: 'subject', scope: 'core', rect: actual }] }, defects: [], uncertainties: [],
        sourcePreservation: [{ entityId: 'lipstick', framing: retained, appearance: retained, relationships: retained }], sourceStyle: retained,
        sourceMeasurements: { sourceImageVersionId: original.imageVersionId, measurements: [scenario === 'unknown' || scenario === 'reuse' ? { entityId: 'lipstick', result: 'unknown', reason: 'The whole-image view cannot separate the tube from the reflection.' } : { entityId: 'lipstick', result: 'measured', rect: tight, reason: 'Independently measured original tube; excludes the brush.' }] },
      }
    }
    output = wallpaperFixtureResponse(descriptor, output, f.repository.list('imageVersion'))
    return { status: 200, headers: { 'content-type': 'application/json' }, bytes: Buffer.from(JSON.stringify({ choices: [{ message: { content: JSON.stringify(output) }, finish_reason: 'stop' }] })) }
  }
  runId = z.object({ runId: z.string() }).parse(await f.action('direct-crop-start', { operationId: 'source-calibration-workflow', name: 'Source calibration workflow', source: { kind: 'local', files: [{ path, name: 'lipstick.png' }] } })).runId
  await f.jobs.drain()
  const state = wallpaperStateSchema.parse(dataOf(f.domain.require('run', runId)).checkpoint.wallpaper), item = state.items[0]; assert.ok(item)
  assert.equal(item.status, unresolved ? expected.sourceCalibration.unresolved : expected.sourceCalibration.confirmed, JSON.stringify({ item, calibrationCalls }))
  if (scenario === 'reuse') {
    assert.ok(initialEdges.size > 0, 'The planning path must establish real endpoint evidence before reuse')
    assert.ok(calibrationEdges.every(edge => !initialEdges.has(edge)), JSON.stringify({ initialEdges: [...initialEdges], calibrationEdges }))
  } else {
  assert.equal(calibrationCalls.length, scenario === 'subpixel' ? expected.sourceCalibration.subpixelRequests : scenario === 'unknown' ? expected.sourceCalibration.unknownRequests : expected.sourceCalibration.requests)
  }
  const attempt = item.attempts[0]; assert.ok(attempt)
  const protectedRect = attempt.plan.objectRoles?.[0]?.rect; assert.ok(protectedRect)
  for (const key of ['x', 'y', 'width', 'height'] as const) assert.ok(Math.abs(protectedRect[key] - estimate[key]) < 1e-12, 'Comparison calibration must not rewrite generation protection')
  assert.equal(!!attempt.generatedImageId, expected.sourceCalibration.generated)
})
