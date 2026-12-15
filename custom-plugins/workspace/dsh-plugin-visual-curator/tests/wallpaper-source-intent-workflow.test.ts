/** Isolated Host workflows bind source-preserving files to an independent final review. */
import { wallpaperFixtureResponse } from './helpers/wallpaper-response.ts'
import assert from 'node:assert/strict'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import sharp from 'sharp'
import { z } from 'zod'
import { Context } from '@deepseek-ai/cordis'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { JobId } from '@deepseek-ai/dsh-jobs'
import LlmRuntime, { type ImageGenerationHandle, type ImageGenerationRequest, type ImageGenerationTask, type ImageGenerationTaskId } from '@deepseek-ai/dsh-llm'
import LocalAttachmentStore from '../../../../packages/attachment/attachment-local/src/index.ts'
import { contentDigest } from '../src/domain/repository.ts'
import { dataOf, specOf, toJson } from '../src/host/runtime.ts'
import { runSchema } from '../src/shared/model.ts'
import { backgroundResolutionSettingsSchema } from '../src/shared/background-resolution.ts'
import { resolveWallpaperProcessing, wallpaperRepairPolicySchema } from '../src/shared/wallpaper-policy.ts'
import { completeCanvasWallpaperPrompts } from '../src/shared/wallpaper-prompts.ts'
import { wallpaperSourceReplanSchema } from '../src/shared/wallpaper-source-intent.ts'
import { wallpaperSettingsSchema, wallpaperStateSchema, wallpaperStoredSourceReviewV4Schema, wallpaperPlanSchema, wallpaperGenerationInputSchema, type WallpaperState } from '../src/shared/wallpaper.ts'
import { serviceFixture } from './helpers/service-fixture.ts'

const receipt = z.object({ runId: z.string() })
const subjectRect = { x: 0.2, y: 0.3, width: 0.6, height: 0.6 }
const sourceFocus = { x: 0.35, y: 0.35, width: 0.3, height: 0.3 }
const defaultSubjectFill = { version: 'source-intent-v2', minimumSubjectScaleRatio: 0.9, alignment: 'subject-fill-v1', wholeSubjectSafety: 'extrema-v3', outlineVerification: 'native-crops-v1', peripheralFrameAdaptation: 'verified-v4', portraitShoulderOutpaint: { maxSingleSideWidthRatio: 0.1, maxTotalWidthRatio: 0.2 }, boundaryInspection: 'projected-crop-v1', fill: { safeOccupancy: 0.86, minimumRetainedAxis: 0.4, maximumCenterDrift: 0.08, relativeLayout: { minimumRelativeScaleRatio: 0.8, minimumWholeAspectRatio: 0.65 } } }
type ReviewResult = 'pass' | 'unknown' | 'legacy-response' | 'layout-correction' | 'invalid-replan' | 'layout-retry' | 'historical-size' | 'paired-pass' | 'paired-unknown' | 'paired-small'

async function sourceWorkflow(t: TestContext, result: ReviewResult = 'pass', uncertainSource = false, historical = false) {
  let exportDirectory = ''
  const legacyPlacement = result === 'layout-correction' || result === 'invalid-replan'
  const paired = result === 'paired-pass' || result === 'paired-unknown' || result === 'paired-small'
  const actionPart = result === 'layout-retry' || paired ? { entityId: 'award', name: 'Held award', rect: { x: 0.6, y: 0.56, width: 0.08, height: 0.1 } } : undefined
  const f = await serviceFixture(undefined, {}, { pickLocalPaths: async kind => kind === 'folder' ? [exportDirectory] : null })
  const context = new Context(), llm = new LlmRuntime(context), attachments = new LocalAttachmentStore(context, { dshHome: f.root })
  const startJob = f.jobs.start
  let historicalJob: Parameters<typeof f.jobs.start>[0] | undefined
  f.jobs.start = spec => { historicalJob = spec; return brandString<JobId>('isolated-held-historical-job') }
  t.after(async () => { try { await f.cleanup() } finally { await context.fiber.dispose() } })
  f.host.llm = llm; f.host.attachments = attachments
  f.service.config.wallpaper.processing = resolveWallpaperProcessing()
  f.service.config.wallpaper.repairPolicy = wallpaperRepairPolicySchema.parse({})
  f.service.config.wallpaper.imageProvider = 'isolated-source-intent'
  f.service.config.wallpaper.imageModel = 'isolated-background'
  f.service.config.wallpaper.decision = { version: 'wallpaper-decision-v1', enabled: false, maxRoundsPerImage: 2, maxDetailRequests: 1 }
  f.service.config.wallpaper.clarity = { ...f.service.config.wallpaper.clarity!, enabled: false }
  f.service.config.wallpaper.backgroundResolution = { ...f.service.config.wallpaper.backgroundResolution!, enabled: false }
  exportDirectory = join(f.root, 'exports'); await mkdir(exportDirectory)
  const source = await sharp({ create: { width: 400, height: 640, channels: 3, background: '#314f66' } }).composite([
    { input: await sharp({ create: { width: 180, height: 240, channels: 3, background: '#d5b389' } }).png().toBuffer(), left: 110, top: 200 },
    { input: await sharp({ create: { width: 200, height: 100, channels: 3, background: '#30241a' } }).png().toBuffer(), left: 100, top: 430 },
  ]).resize(historical ? 1000 : 400, historical ? 1600 : 640).png().toBuffer()
  const path = join(f.root, 'synthetic-partial-portrait.png'); await writeFile(path, source)
  const requests: ImageGenerationRequest[] = [], tasks = new Map<string, ImageGenerationTask>(), reviews: { id: string; requestId: string; protocol: string; roles: string[]; guideId?: string }[] = []
  const generated = await sharp({ create: { width: 1845, height: 3280, channels: 3, background: '#df3158' } }).png().toBuffer()
  let runId = '', plans = 0
  let savedDeliveryPlacement: z.infer<typeof wallpaperPlanSchema>['placement'] | undefined
  const replanFields: string[][] = [], frozenPlans: Omit<z.infer<typeof wallpaperPlanSchema>, 'placement' | 'editPrompt'>[] = []
  const state = (id = runId) => wallpaperStateSchema.parse(dataOf(f.domain.require('run', id)).checkpoint.wallpaper)
  const get = async (handle: ImageGenerationHandle) => {
    const task = tasks.get(handle.id)
    if (!task) throw Object.assign(new Error('No isolated receipt.'), { code: 'IMAGE_GENERATION_NOT_FOUND' })
    return task
  }
  const startImage = async (request: ImageGenerationRequest) => {
    requests.push(request)
    const moving = result === 'layout-correction' || result === 'invalid-replan' || result === 'layout-retry'
    const background = result === 'layout-retry' ? '#456b55' : '#314f66'
    const pixels = moving ? await sharp(Buffer.from(`<svg width="1845" height="3280"><rect width="1845" height="3280" fill="${background}"/><rect x="553" y="${requests.length === 1 ? 328 : 1246}" width="553" height="1312" fill="#d5b389"/></svg>`)).png().toBuffer() : generated
    const original = await attachments.saveFile({ data: pixels, name: 'synthetic-provider-canvas.png' })
    const [preview] = await attachments.saveImages([{ data: pixels, mediaType: 'image/png' }]); assert.ok(preview)
    const task: ImageGenerationTask = { id: request.id, provider: request.provider, model: request.model, taskId: brandString<ImageGenerationTaskId>('isolated-source-task'), state: 'succeeded', images: [{ original, preview }] }
    tasks.set(request.id, task)
    return task
  }
  context.effect(() => llm.registerImageProvider('isolated-source-intent', {
    async listModels() { return [{ id: 'isolated-background', name: 'Isolated background' }] },
    async listSources() { return [{ id: 'isolated-account', name: 'Isolated account', available: true, models: [{ id: 'isolated-background', name: 'Isolated background' }] }] },
    async generate() { throw new Error('Use the recoverable fixture image operation.') },
    get, start: startImage,
  }))
  const pairRequests: string[] = []
  const send = f.http.request.bind(f.http)
  f.http.request = async (url, request) => {
    if (!url.startsWith('https://vision.example.test')) return send(url, request)
    const messages = z.object({ messages: z.array(z.object({ role: z.string(), content: z.union([z.string(), z.array(z.object({ text: z.string().optional() }).passthrough())]) })) }).parse(JSON.parse(Buffer.from(request.body!).toString('utf8'))).messages
    const content = messages.find(message => message.role === 'user')?.content; assert.ok(Array.isArray(content))
    const descriptor = z.object({ input: z.object({ operation: z.string(), requestId: z.string(), usage: z.unknown().optional(), images: z.array(z.object({ imageVersionId: z.string(), role: z.string() })) }), outputSchema: z.json() }).parse(JSON.parse(content[0]!.text!))
    const input = descriptor.input, original = input.images.find(image => image.role === 'wallpaper-original'); assert.ok(original)
    if (JSON.stringify(descriptor.outputSchema).includes('paired-action-parts-v1')) {
      assert.ok(actionPart)
      pairRequests.push(input.requestId)
      const currentRun = f.repository.list('run').find(row => input.requestId.startsWith(row.id + ':')); assert.ok(currentRun)
      const attempt = state(currentRun.id).items[0]?.attempts.at(-1); assert.ok(attempt)
      const settings = wallpaperSettingsSchema.parse(specOf(currentRun).fixed.wallpaper), image = f.domain.require('imageVersion', original.imageVersionId)
      const views = z.object({ imageRepresentations: z.array(z.object({ imageVersionId: z.string(), sourceImageVersionId: z.string().optional(), sourceRect: z.object({ x: z.number(), y: z.number(), width: z.number(), height: z.number() }).optional() })) }).parse(input.usage).imageRepresentations
      const sourceView = views.find(view => view.sourceImageVersionId === original.imageVersionId && view.sourceRect), outputView = views.find(view => view.sourceImageVersionId !== original.imageVersionId && view.sourceRect)
      assert.ok(sourceView?.sourceRect && outputView?.sourceRect)
      const sourceWidth = Math.round(image.geometry.width * attempt.plan.placement.scale), sourceHeight = Math.round(image.geometry.height * attempt.plan.placement.scale)
      const expected = { x: (attempt.plan.placement.left + actionPart.rect.x * sourceWidth) / settings.width, y: (attempt.plan.placement.top + actionPart.rect.y * sourceHeight) / settings.height, width: actionPart.rect.width * sourceWidth / settings.width, height: actionPart.rect.height * sourceHeight / settings.height }
      const actual = result === 'paired-small' ? { ...expected, width: expected.width * 0.4, height: expected.height * 0.4 } : expected
      const local = (rect: typeof expected, crop: typeof expected) => ({ x: (rect.x - crop.x) / crop.width, y: (rect.y - crop.y) / crop.height, width: rect.width / crop.width, height: rect.height / crop.height })
      const output = { version: 'paired-action-parts-v1', measurements: [result === 'paired-unknown' ? { entityId: actionPart.entityId, result: 'unknown', reason: 'The held part endpoint cannot be independently identified.' } : { entityId: actionPart.entityId, result: 'measured', source: { cropImageVersionId: sourceView.imageVersionId, rect: local(actionPart.rect, sourceView.sourceRect), complete: true, unrelatedExcluded: true }, output: { cropImageVersionId: outputView.imageVersionId, rect: local(actual, outputView.sourceRect), complete: true, unrelatedExcluded: true }, reason: 'Both local images measure only the same held award, excluding fingers and the sleeve.' }] }
      return { status: 200, headers: { 'content-type': 'application/json' }, bytes: Buffer.from(JSON.stringify({ choices: [{ message: { content: JSON.stringify(output) }, finish_reason: 'stop' }] })) }
    }
    let output: unknown
    if (input.operation === 'wallpaper-plan') {
      const fields = Object.keys(z.object({ properties: z.record(z.string(), z.unknown()) }).parse(descriptor.outputSchema).properties).sort()
      if (fields.includes('objectRoles')) plans++
      if (fields.join(',') === 'editPrompt,imageVersionId,reason') {
        replanFields.push(fields)
        const frozen = z.object({ frozenSourcePlan: wallpaperPlanSchema.omit({ placement: true, editPrompt: true }).strict() }).parse(input.usage).frozenSourcePlan
        frozenPlans.push(frozen)
        output = { imageVersionId: original.imageVersionId, editPrompt: 'Move the entire group down to the Host target layout while retaining the original cropped upper body, smile, glasses, clothing and lectern occlusion.', reason: 'Correct only the observed top overflow; retain the frozen source facts.', ...(result === 'invalid-replan' ? { objectRoles: [] } : {}) }
      } else output = { version: 1, imageVersionId: original.imageVersionId, mode: 'single', subject: 'Synthetic half-length portrait behind a lectern', evidence: 'The fixture records a visible upper body and the original foreground occlusion.',
        ...(fields.includes('focalSubject') ? { focalSubject: { name: 'Portrait', entityIds: ['portrait'], reason: 'The portrait is the single focal subject; the award is its critical held part.' } } : {}),
        ...(fields.includes('handAssessments') ? { handAssessments: [{ entityId: 'portrait', kind: 'person', left: { kind: 'ordinary' }, right: { kind: 'ordinary' } }] } : {}),
        ...(fields.includes('presentationAssessments') ? { presentationAssessments: [{ entityId: 'portrait', kind: 'independent', evidence: 'The portrait is the sole focal subject in the original scene.' }] } : {}),
        ...(historical ? {} : { sourceMedium: 'photograph', ...(legacyPlacement ? {} : { actionPartIds: actionPart ? [actionPart.entityId] : [] }) }), priorities: ['Keep the original smile and glasses.'], anchors: ['Continue the same dark blue stage.'], truncations: [], uncertainties: [],
        objectRoles: [{ entityId: 'portrait', name: 'Portrait', role: 'primary', safetyClass: 'general', evidence: 'This is the single focal subject.', rect: subjectRect, sourceEdges: [], ...(historical ? {} : { sourceIntent: { framing: uncertainSource ? 'uncertain' : 'partial', visibility: uncertainSource ? 'uncertain' : 'occluded', preserve: ['Keep the original smile, glasses and clothing.'], relationships: ['The original lectern occludes the lower body.'], ...(uncertainSource ? {} : { layoutFocus: sourceFocus }) } }) },
          ...(actionPart ? [{ ...actionPart, role: 'critical-part', evidence: 'The subject holds the visible award.', sourceEdges: [], sourceIntent: { framing: 'whole', visibility: 'visible', preserve: ['Keep the visible award.'], relationships: ['The award remains in the subject’s hand.'] } }] : [])],
        regions: [{ entityId: 'portrait', name: 'Portrait', role: 'subject', rect: subjectRect }, ...(actionPart ? [{ ...actionPart, role: 'critical' }] : [])], reason: 'Retain the source view and keep its focal upper body prominent.', editPrompt: 'Extend only the dark blue stage; keep the upper-body framing and do not reveal legs.' }
    } else {
      assert.equal(input.operation, 'wallpaper-review')
      const actual = input.images.find(image => image.role === 'actual-wallpaper'); assert.ok(actual)
      const protocol = historical ? 'practical-v1' : 'practical-v2'
      assert.ok(input.requestId.endsWith(':safety-crops') || JSON.stringify(descriptor.outputSchema).includes(protocol), 'Full reviews retain the task-frozen preservation protocol; local crops only measure endpoints')
      const guide = input.images.find(image => image.role === 'wallpaper-layout-only')
      reviews.push({ id: actual.imageVersionId, requestId: input.requestId, protocol, roles: input.images.map(image => image.role), ...(guide ? { guideId: guide.imageVersionId } : {}) })
      const currentRun = f.repository.list('run').find(row => input.requestId.startsWith(row.id + ':')); assert.ok(currentRun)
      const attempt = state(currentRun.id).items[0]?.attempts.at(-1); assert.ok(attempt)
      const sourceImage = f.domain.require('imageVersion', original.imageVersionId), settings = wallpaperSettingsSchema.parse(specOf(currentRun).fixed.wallpaper)
      const placement = result === 'historical-size' ? (savedDeliveryPlacement ??= { ...attempt.plan.placement }) : attempt.plan.placement
      const positioned = (rect: typeof subjectRect) => ({ x: (placement.left + rect.x * sourceImage.geometry.width * placement.scale) / settings.width, y: (placement.top + rect.y * sourceImage.geometry.height * placement.scale) / settings.height, width: rect.width * sourceImage.geometry.width * placement.scale / settings.width, height: rect.height * sourceImage.geometry.height * placement.scale / settings.height })
      const moving = result === 'layout-correction' || result === 'invalid-replan'
      const measured = (rect: typeof subjectRect) => result === 'layout-retry' && requests.length === 1 ? { ...positioned(rect), y: rect === subjectRect ? 0.1 : 0.15 } : moving ? rect === subjectRect ? { x: 0.3, y: requests.length === 1 ? 0.1 : 0.38, width: 0.3, height: 0.4 } : { x: 0.35, y: requests.length === 1 ? 0.15 : 0.45, width: 0.2, height: 0.2 } : positioned(rect)
      const satisfied = { result: 'satisfied', reason: 'The independently scripted final finding retains this source property.' }
      output = { reviewVersion: 'wallpaper-review-source-v4', protocol: historical || result === 'legacy-response' ? 'practical-v1' : 'practical-v2', sourceImageVersionId: original.imageVersionId, outputImageVersionId: actual.imageVersionId, mode: 'single', subject: 'Synthetic half-length portrait',
        actualLayout: { regions: [{ entityId: 'portrait', name: 'Portrait', role: 'subject', scope: 'core', rect: measured(subjectRect), ...(historical || result === 'legacy-response' ? {} : { layoutFocus: measured(sourceFocus) }) },
          ...(actionPart ? [{ ...actionPart, role: 'critical', scope: 'core', rect: paired ? { ...positioned(actionPart.rect), width: positioned(actionPart.rect).width * 0.4, height: positioned(actionPart.rect).height * 0.4 } : positioned(actionPart.rect) }] : [])] }, defects: [], uncertainties: [],
        ...(historical || result === 'legacy-response' ? {} : { sourcePreservation: [{ entityId: 'portrait', framing: satisfied, appearance: result === 'unknown' ? { result: 'unknown', reason: 'The final eye detail cannot be established from the isolated observation.' } : satisfied, relationships: satisfied },
          ...(actionPart ? [{ entityId: actionPart.entityId, framing: satisfied, appearance: satisfied, relationships: satisfied }] : [])], sourceStyle: satisfied,
          sourceMeasurements: { sourceImageVersionId: original.imageVersionId, measurements: [{ entityId: 'portrait', result: 'measured', rect: subjectRect, reason: 'The scripted original portrait excludes the surrounding background.' }, ...(actionPart ? [{ entityId: actionPart.entityId, result: 'measured', rect: actionPart.rect, reason: 'The scripted original award excludes fingers and the sleeve.' }] : [])] } }) }
    }
    const { properties } = z.object({ properties: z.record(z.string(), z.unknown()) }).parse(descriptor.outputSchema)
    if ('sourceExtrema' in properties || 'measurements' in properties || 'boundaryCrops' in properties || z.object({ protocol: z.literal('practical-v2') }).safeParse(output).success) output = wallpaperFixtureResponse(descriptor, output, f.repository.list('imageVersion'))
    return { status: 200, headers: { 'content-type': 'application/json' }, bytes: Buffer.from(JSON.stringify({ choices: [{ message: { content: JSON.stringify(output) }, finish_reason: 'stop' }] })) }
  }
  await f.service.initialize()
  const start = async () => {
    runId = receipt.parse(await f.action('direct-crop-start', { operationId: 'source-intent-isolated', name: 'Isolated source-intent batch', source: { kind: 'local', files: [{ path, name: 'synthetic-partial-portrait.png' }] } })).runId
    const run = f.domain.require('run', runId), spec = specOf(run)
    const fixed: typeof spec.fixed = { ...spec.fixed, completeCanvasInputPolicy: 'sole-original-v1' }
    delete fixed.expansionPreviewPrompt
    if (historical || legacyPlacement) {
      const settings = wallpaperSettingsSchema.parse(spec.fixed.wallpaper)
      if (historical) delete settings.sourceIntentPolicy
      else settings.sourceIntentPolicy = { version: 'source-intent-v1', minimumSubjectScaleRatio: 0.9 }
      const prompts = completeCanvasWallpaperPrompts(settings, !historical)
      Object.assign(fixed, { wallpaper: toJson(settings), prompts: toJson(prompts), promptDigest: contentDigest(prompts) })
      delete fixed.completeCanvasInputPolicy
    }
    const record = runSchema.parse({ ...run, spec: toJson({ ...spec, fixed, specDigest: contentDigest({ kind: spec.kind, config: spec.config, input: spec.input, fixed }) }) })
    const aggregateId = 'run:' + runId, manifest = f.repository.manifest(aggregateId); assert.ok(manifest)
    await f.repository.commit({ aggregateId, expectedRevision: manifest.revision, operationId: 'record-isolated-historical-policy', request: { completeCanvasInputPolicy: fixed.completeCanvasInputPolicy ?? 'absent' }, records: [record], state: { runId } })
    assert.ok(historicalJob)
    f.jobs.start = startJob; startJob(historicalJob)
    await f.jobs.drain()
    return runId
  }
  const replaceState = async (next: WallpaperState) => {
    const run = f.domain.require('run', runId), data = dataOf(run), aggregateId = 'run:' + runId, manifest = f.repository.manifest(aggregateId); assert.ok(manifest)
    const record = runSchema.parse({ ...run, data: toJson({ ...data, checkpoint: { ...data.checkpoint, wallpaper: toJson(next) } }) })
    await f.repository.commit({ aggregateId, expectedRevision: manifest.revision, operationId: 'isolated-tamper-' + manifest.revision, request: {}, records: [record], state: { runId } })
  }
  const diagnostics = (id = runId) => JSON.stringify({ items: state(id).items.map(item => ({ status: item.status, reason: item.reason, errorCode: item.errorCode, failedStep: item.failedStep, checks: item.attempts.map(attempt => attempt.checks) })), requests: f.repository.list('request').map(row => ({ state: row.state, diagnostics: z.object({ diagnostics: z.unknown().optional() }).parse(row.data).diagnostics })) })
  return { f, start, state, requests, generated, reviews, source, replanFields, frozenPlans, plans: () => plans, attachments, replaceState, diagnostics, pairRequests }
}

test('a frozen sole-original batch sends one unmarked original and adopts the entire provider canvas', async t => {
  const w = await sourceWorkflow(t), runId = await w.start(), item = w.state().items[0]; assert.ok(item)
  assert.equal(item.status, 'passed', w.diagnostics())
  const attempt = item.attempts.at(-1); assert.ok(attempt?.outputId && attempt.canvasId)
  const settings = wallpaperSettingsSchema.parse(specOf(w.f.domain.require('run', runId)).fixed.wallpaper)
  assert.deepEqual(settings.sourceIntentPolicy, defaultSubjectFill)
  assert.equal(attempt.compositionMode, 'generated-canvas-v1'); assert.equal(attempt.sourceIntentProof, undefined)
  assert.equal(attempt.generationInput?.version, 'wallpaper-edit-input-v4')
  assert.deepEqual(attempt.generationInput.references.map(reference => reference.role), ['original'])
  assert.equal(w.requests.length, 1); assert.equal(w.plans(), 1)
  assert.equal(w.reviews.filter(review => !review.requestId.endsWith(':safety-crops')).length, 1)
  assert.ok(w.reviews.every(review => review.id === attempt.outputId))
  const request = w.requests[0]; assert.ok(request)
  assert.equal(request.mask, undefined)
  assert.equal(attempt.maskId, undefined)
  assert.ok(attempt.plan.editPrompt && !request.prompt.includes(attempt.plan.editPrompt))
  assert.doesNotMatch(request.prompt, /"preserve"|"relationships"|desiredSourceTransform|desiredRegions/)
  assert.match(request.prompt, /不要补造画外人物结构/)
  assert.equal(request.prompt.includes('必须拉远镜头'), false)
  assert.equal(request.references.length, 1)
  assert.match(request.prompt, /以唯一原图为参考/)
  assert.match(request.prompt, /从完整成品左上角计量/)
  assert.match(request.prompt, /不要缩放并嵌入原图矩形/)
  const reference = request.references[0]; assert.ok(reference)
  assert.deepEqual({ width: reference.width, height: reference.height }, { width: 400, height: 640 })
  const canvas = w.f.domain.require('imageVersion', attempt.canvasId)
  assert.deepEqual({ width: canvas.geometry.width, height: canvas.geometry.height }, { width: 400, height: 640 })
  assert.deepEqual(await w.f.files.read(canvas.blob), w.source)
  assert.ok(attempt.plan.placement.scale > 1)
  assert.ok(attempt.layoutAnalysisId)
  const guide = w.f.domain.require('imageVersion', attempt.layoutAnalysisId)
  const guideBytes = await w.f.files.read(guide.blob)
  const border = await sharp(guideBytes).extract({ left: settings.safe.left, top: 100, width: 1, height: 1 }).removeAlpha().raw().toBuffer()
  assert.deepEqual([...border], [50, 216, 232], 'The separate guide includes the actual cyan safety boundary')
  const output = w.f.domain.require('imageVersion', attempt.outputId)
  assert.deepEqual(await sharp(await w.f.files.read(output.blob)).raw().toBuffer(), await sharp(w.generated).raw().toBuffer(), 'Even source-covered positions must contain provider pixels; this transport test does not assess visual quality')
  const exported = z.object({ files: z.number(), directory: z.string() }).parse(await w.f.action('direct-crop-export', { runId, title: 'Export isolated complete canvas' }))
  assert.equal(exported.files, 1)
  const manifest = z.object({ files: z.array(z.object({ name: z.string(), outputDigest: z.string(), review: z.object({ practicalReview: z.object({ version: z.string() }) }) })) }).parse(JSON.parse(await readFile(join(exported.directory, 'manifest.json'), 'utf8')))
  const row = manifest.files[0]; assert.ok(row)
  assert.equal(row.outputDigest, output.blob.digest); assert.equal(row.review.practicalReview.version, 'practical-v2')
  assert.deepEqual(await readFile(join(exported.directory, row.name)), await w.f.files.read(output.blob))
})

test('paired action-part calibration corrects scope before any additional generation', async t => {
  const w = await sourceWorkflow(t, 'paired-pass'), runId = await w.start(), item = w.state().items[0]
  assert.equal(item?.status, 'passed', w.diagnostics())
  assert.equal(w.requests.length, 1, 'The saved provider canvas must not be regenerated for inconsistent measurement scopes')
  assert.equal(w.pairRequests.length, 1)
  assert.equal(specOf(w.f.domain.require('run', runId)).fixed.actionPartMeasurement, 'paired-crops-v1')
  const attempt = item?.attempts.at(-1)
  assert.ok(attempt?.review && 'criticalDetail' in attempt.review)
  assert.equal(attempt.review.criticalDetail?.requestId, w.pairRequests[0])
  const settings = wallpaperSettingsSchema.parse(specOf(w.f.domain.require('run', runId)).fixed.wallpaper)
  assert.ok(settings.sourceIntentPolicy?.alignment === 'subject-fill-v1')
  assert.equal(settings.sourceIntentPolicy.fill.relativeLayout?.minimumRelativeScaleRatio, 0.8)
  assert.equal(settings.maxReworks, 1)
})

test('unknown paired action-part boundaries retain the output without another generation', async t => {
  const w = await sourceWorkflow(t, 'paired-unknown'), runId = await w.start(), item = w.state().items[0]
  assert.equal(item?.status, 'needs-review', w.diagnostics())
  assert.equal(w.requests.length, 1)
  assert.equal(w.pairRequests.length, 1)
  assert.match(item?.reason ?? '', /范围尚未配对确认/)
  assert.equal(w.f.repository.list('selection').length, 0)
})

test('paired confirmation of genuine shrinkage retains rejection and the existing rework ceiling', async t => {
  const w = await sourceWorkflow(t, 'paired-small'), runId = await w.start(), item = w.state().items[0]
  assert.equal(item?.status, 'needs-review', w.diagnostics())
  assert.ok(w.requests.length <= 2, 'The fix must not increase maxReworks or maxEditsPerImage')
  assert.ok(w.pairRequests.length >= 1)
  const reviews = item.attempts.flatMap(attempt => attempt.review ? [wallpaperStoredSourceReviewV4Schema.parse(attempt.review)] : [])
  assert.ok(reviews.length > 0)
  assert.ok(reviews.every(review => review.layoutChecks.includes('action-part-too-small:Held award')))
  assert.equal(w.f.repository.list('selection').length, 0)
})

test('unknown final preservation retains the saved output without another generation or export qualification', async t => {
  const w = await sourceWorkflow(t, 'unknown'), runId = await w.start(), item = w.state().items[0]; assert.ok(item)
  assert.equal(item.status, 'needs-review', w.diagnostics())
  assert.equal(w.requests.length, 1); assert.equal(w.plans(), 1)
  assert.equal(w.reviews.filter(review => !review.requestId.endsWith(':safety-crops')).length, 1)
  assert.ok(w.reviews.every(review => review.id === item.attempts.at(-1)?.outputId))
  assert.ok(item.attempts.at(-1)?.outputId); assert.equal(item.attempts.at(-1)?.sourceIntentProof, undefined)
  assert.equal(w.f.repository.list('selection').length, 0)
  await assert.rejects(w.f.action('direct-crop-export', { runId, title: 'Unknown is not approved' }), /no independently approved/)
})

test('current review derives a feasible reference without editing an oversized historical plan or its pixels', async t => {
  const w = await sourceWorkflow(t, 'historical-size'), runId = await w.start()
  const saved = w.state(), item = saved.items[0], prior = item?.attempts.at(-1)
  assert.ok(item && prior?.outputId && prior.generationInput && item.status === 'passed', w.diagnostics())
  const originalPlacement = { ...prior.plan.placement }
  prior.plan.placement.scale *= 1.5
  await w.replaceState(saved)
  const preservedParent = contentDigest(w.f.domain.require('run', runId))
  const result = receipt.parse(await w.f.action('wallpaper-continue', { runId, operationId: 'current-reference', review: { outputId: prior.outputId } }))
  await w.f.jobs.drain()
  const reviewed = w.state(result.runId).items[0], attempt = reviewed?.attempts.at(-1)
  assert.equal(reviewed?.status, 'passed', w.diagnostics(result.runId))
  assert.equal(attempt?.outputId, prior.outputId)
  assert.deepEqual(attempt?.plan, prior.plan)
  assert.deepEqual(attempt?.reviewReferencePlan?.placement, originalPlacement)
  assert.deepEqual(attempt?.generationInput, prior.generationInput)
  assert.equal(contentDigest(w.f.domain.require('run', runId)), preservedParent)
  assert.equal(w.requests.length, 1)
})

test('current review measures the saved candidate when the frozen top frame contact has no feasible safe-area fit', async t => {
  const w = await sourceWorkflow(t, 'historical-size'), runId = await w.start()
  const saved = w.state(), prior = saved.items[0]?.attempts.at(-1)
  const object = prior?.plan.objectRoles?.[0], region = prior?.plan.regions[0]
  assert.ok(prior?.outputId && object?.sourceIntent && region)
  object.rect = { ...object.rect, y: 0, height: object.rect.y + object.rect.height }
  object.sourceEdges = ['top']
  object.sourceIntent.visibility = 'frame-cropped'
  region.rect = object.rect
  prior.plan.placement.top = 0
  await w.replaceState(saved)
  const preservedParent = contentDigest(w.f.domain.require('run', runId))
  const calls = w.reviews.length
  const child = receipt.parse(await w.f.action('wallpaper-continue', { runId, operationId: 'conflicting-review-reference', review: { outputId: prior.outputId } }))
  await w.f.jobs.drain()
  const reviewed = w.state(child.runId).items[0], attempt = reviewed?.attempts.at(-1)
  assert.ok(reviewed && attempt && reviewed.status !== 'passed', w.diagnostics(child.runId))
  assert.equal(attempt.reviewReferencePlan, null)
  assert.equal(attempt.outputId, prior.outputId)
  assert.deepEqual(attempt.plan, prior.plan)
  const review = wallpaperStoredSourceReviewV4Schema.parse(attempt.postResolutionReview?.review ?? attempt.review)
  assert.ok(review.layoutChecks.includes('source-frame-lost:top:Portrait'))
  assert.ok(w.reviews.slice(calls).some(row => row.id === prior.outputId))
  assert.equal(w.requests.length, 1)
  assert.equal(contentDigest(w.f.domain.require('run', runId)), preservedParent)
  await assert.rejects(w.f.action('direct-crop-export', { runId: child.runId, title: 'Conflicting layout is not approved' }), /no independently approved/)
})

test('a V2 layout deviation measures the actual candidate before retrying from one original', async t => {
  const w = await sourceWorkflow(t, 'layout-retry'), runId = await w.start()
  const item = w.state().items[0]; assert.ok(item)
  assert.equal(item.status, 'passed', w.diagnostics())
  assert.equal(w.requests.length, 2); assert.equal(w.plans(), 1); assert.equal(w.replanFields.length, 0)
  const first = item.attempts[0], last = item.attempts.at(-1); assert.ok(first?.generationInput && last?.generationInput)
  assert.ok(first.outputId && first.layoutAnalysisId)
  assert.equal(w.reviews[0]?.guideId, first.layoutAnalysisId, 'The independent first review compares the planned guide when the portrait carries an action part')
  const confirmation = w.reviews.find(review => review.requestId.endsWith(':safety-crops'))
  assert.ok(confirmation)
  assert.equal(confirmation.id, first.outputId)
  assert.ok(confirmation.roles.includes('actual-wallpaper-detail-only'), 'The endpoint confirmation measures a crop of the rejected candidate')
  assert.equal(confirmation.guideId, undefined, 'Localized endpoint evidence must not be taken from the planned guide')
  assert.equal(first.generationInput.version, 'wallpaper-edit-input-v4')
  assert.equal(last.generationInput.version, 'wallpaper-edit-input-v4')
  assert.equal(last.plan.imageVersionId, first.plan.imageVersionId)
  assert.equal(last.plan.mode, first.plan.mode)
  assert.equal(last.plan.sourceMedium, first.plan.sourceMedium)
  assert.deepEqual(last.plan.objectRoles?.map(({ rect: _protection, ...facts }) => facts), first.plan.objectRoles?.map(({ rect: _protection, ...facts }) => facts))
  const settings = wallpaperSettingsSchema.parse(specOf(w.f.domain.require('run', runId)).fixed.wallpaper)
  const source = w.f.domain.require('imageVersion', first.plan.imageVersionId)
  for (const original of first.plan.objectRoles ?? []) {
    const protectedObject = last.plan.objectRoles?.find(object => object.entityId === original.entityId)
    assert.ok(protectedObject)
    assert.ok(protectedObject.rect.x <= original.rect.x && protectedObject.rect.y <= original.rect.y)
    assert.ok(protectedObject.rect.x + protectedObject.rect.width >= original.rect.x + original.rect.width)
    assert.ok(protectedObject.rect.y + protectedObject.rect.height >= original.rect.y + original.rect.height)
    const top = last.plan.placement.top + protectedObject.rect.y * Math.round(source.geometry.height * last.plan.placement.scale)
    assert.ok(top >= settings.safe.top, 'The corrected source protection stays below the hard top safety line')
  }
  assert.equal(last.plan.objectRoles?.find(object => object.entityId === 'portrait')?.rect.y, 0, 'The rejected 328px endpoint projects above the original source and requires additional conservative protection')
  assert.deepEqual(last.generationInput.references, first.generationInput.references)
  assert.deepEqual(w.requests.map(request => request.mask), [undefined, undefined])
  assert.match(last.generationInput.prompt, /从完整成品左上角计量/)
})

test('manual plan admission accepts the saved V2 enlarged reference without changing its parent history', async t => {
  const w = await sourceWorkflow(t), runId = await w.start(), item = w.state().items[0], attempt = item?.attempts.at(-1)
  assert.ok(item && attempt && attempt.plan.placement.scale > 1)
  const parentDigest = contentDigest(w.f.domain.require('run', runId))
  w.f.jobs.start = () => brandString<JobId>('isolated-held-manual-plan')
  const next = receipt.parse(await w.f.action('wallpaper-plan-update', { runId, imageVersionId: item.imageVersionId, plan: toJson(attempt.plan), operationId: 'same-enlarged-reference' }))
  assert.notEqual(next.runId, runId)
  assert.equal(contentDigest(w.f.domain.require('run', runId)), parentDigest)
  const initial = wallpaperStateSchema.parse(specOf(w.f.domain.require('run', next.runId)).fixed.initialWallpaperState)
  assert.equal(initial.items[0]?.attempts.at(-1)?.plan.placement.scale, attempt.plan.placement.scale)
})

test('the new final-review request rejects a legacy empty-defect response without regenerating', async t => {
  const w = await sourceWorkflow(t, 'legacy-response'), runId = await w.start(), item = w.state().items[0]; assert.ok(item)
  assert.equal(item.status, 'technical-failed', w.diagnostics())
  assert.equal(item.errorCode, 'vision-invalid-output'); assert.equal(item.failedStep, 'reviewing')
  assert.equal(w.requests.length, 1); assert.equal(w.reviews.length, 1)
  assert.ok(item.attempts.at(-1)?.outputId); assert.equal(item.attempts.at(-1)?.sourceIntentProof, undefined)
  assert.equal(w.f.repository.list('selection').length, 0)
  await assert.rejects(w.f.action('direct-crop-export', { runId, title: 'Legacy response is not current evidence' }), /no independently approved/)
})

test('uncertain original visibility stops before the image provider is called', async t => {
  const w = await sourceWorkflow(t, 'pass', true); await w.start()
  const item = w.state().items[0]; assert.ok(item)
  assert.equal(item.status, 'needs-review', w.diagnostics())
  assert.equal(item.reason, 'source-intent-unconfirmed')
  assert.equal(w.plans(), 1); assert.equal(w.requests.length, 0); assert.equal(w.reviews.length, 0)
  assert.equal(w.f.repository.list('selection').length, 0)
})

test('a frozen historical task without source intent retains its original full-canvas generation and compact protocol', async t => {
  const w = await sourceWorkflow(t, 'pass', false, true), runId = await w.start(), item = w.state().items[0]; assert.ok(item)
  assert.equal(item.status, 'passed', w.diagnostics())
  const settings = wallpaperSettingsSchema.parse(specOf(w.f.domain.require('run', runId)).fixed.wallpaper), attempt = item.attempts.at(-1); assert.ok(attempt?.outputId)
  assert.equal(settings.sourceIntentPolicy, undefined)
  assert.equal(attempt.compositionMode, 'generated-canvas-v1'); assert.equal(attempt.sourceIntentProof, undefined)
  assert.equal(attempt.plan.sourceMedium, undefined); assert.equal(attempt.plan.objectRoles?.[0]?.sourceIntent, undefined)
  assert.equal(w.requests.length, 1); assert.equal(w.requests[0]?.mask, undefined)
  assert.equal(w.reviews[0]?.protocol, 'practical-v1')
  assert.equal(wallpaperStoredSourceReviewV4Schema.parse(attempt.review).practicalReview?.sourcePreservation, undefined)
  assert.deepEqual(await sharp(await w.f.files.read(w.f.domain.require('imageVersion', attempt.outputId).blob)).raw().toBuffer(), await sharp(w.generated).raw().toBuffer())
})

test('complete-canvas reprocessing reuses its full-reference receipt and retains source intent and final V2 review', async t => {
  const w = await sourceWorkflow(t), parentId = await w.start(), original = w.state().items[0]; assert.ok(original)
  assert.equal(original.status, 'passed', w.diagnostics())
  const prior = original.attempts.at(-1); assert.ok(prior?.generation && prior.outputId)
  const parentDigest = contentDigest(w.f.domain.require('run', parentId)), reviewCount = w.reviews.length
  w.f.service.config.wallpaper.backgroundResolution = backgroundResolutionSettingsSchema.parse({ version: 'espcn-background-v1' })
  const request = { runId: parentId, operationId: 'reprocess-preserved-background', recompose: { imageVersionId: original.imageVersionId, revision: prior.revision, mode: 'generated-canvas-v1', reviewPolicy: 'current', backgroundResolution: 'current' } }
  const childId = receipt.parse(await w.f.action('wallpaper-continue', request)).runId
  await w.f.jobs.drain()
  const childRun = w.f.domain.require('run', childId), child = w.state(childId).items[0]; assert.ok(child)
  assert.equal(child.status, 'passed', w.diagnostics(childId))
  const latest = child.attempts.at(-1); assert.ok(latest?.outputId)
  const settings = wallpaperSettingsSchema.parse(specOf(childRun).fixed.wallpaper), output = w.f.domain.require('imageVersion', latest.outputId)
  assert.deepEqual(settings.sourceIntentPolicy, defaultSubjectFill)
  assert.equal(latest.compositionMode, 'generated-canvas-v1')
  assert.deepEqual(latest.generation, prior.generation); assert.deepEqual(latest.generationInput, prior.generationInput)
  assert.equal(w.requests.length, 1, 'Reprocessing must retrieve the saved provider receipt without another generation')
  assert.equal(child.edits, original.edits); assert.equal(w.plans(), 1)
  assert.ok(w.reviews.length > reviewCount)
  assert.equal(w.reviews.at(-1)?.id, output.id)
  assert.ok(w.reviews.slice(reviewCount).every(review => review.protocol === 'practical-v2'))
  assert.equal(wallpaperStoredSourceReviewV4Schema.parse(latest.postResolutionReview?.review ?? latest.review).practicalReview?.version, 'practical-v2')
  assert.equal(latest.sourceIntentProof, undefined)
  assert.equal(contentDigest(w.f.domain.require('run', parentId)), parentDigest)
  const exported = z.object({ files: z.number() }).parse(await w.f.action('direct-crop-export', { runId: childId, title: 'Export reprocessed source-intent result' }))
  assert.equal(exported.files, 1)
})

test('resuming a historical single-reference receipt keeps the recorded role and prompt', async t => {
  const w = await sourceWorkflow(t), runId = await w.start(), saved = w.state(), item = saved.items[0], prior = item?.attempts.at(-1)
  assert.ok(item?.originalId && prior?.generationInput)
  const original = prior.generationInput.references.find(reference => reference.role === 'original'); assert.ok(original)
  prior.generationInput = wallpaperGenerationInputSchema.parse({ version: 'wallpaper-edit-input-v4', prompt: 'Historical single-original complete-canvas request.', references: [{ ...original, role: 'canvas' }] })
  prior.canvasId = item.originalId
  const frozen = structuredClone(prior.generationInput)
  await w.replaceState(saved)
  const parentDigest = contentDigest(w.f.domain.require('run', runId))
  const childId = receipt.parse(await w.f.action('wallpaper-continue', { runId, operationId: 'resume-legacy-v4-reference', recompose: { imageVersionId: item.imageVersionId, revision: prior.revision, mode: 'generated-canvas-v1', reviewPolicy: 'current' } })).runId
  await w.f.jobs.drain()
  const current = w.state(childId).items[0]; assert.ok(current)
  assert.equal(current.status, 'passed', w.diagnostics(childId))
  assert.deepEqual(current.attempts.at(-1)?.generationInput, frozen)
  assert.equal(current.edits, item.edits); assert.equal(w.requests.length, 1)
  assert.equal(contentDigest(w.f.domain.require('run', runId)), parentDigest)
})

test('retired restoration receipts cannot be relabeled, recomposed or exported while historical records remain unchanged', async t => {
  const w = await sourceWorkflow(t), runId = await w.start(), saved = w.state(), item = saved.items[0], attempt = item?.attempts.at(-1)
  assert.ok(item && attempt?.outputId && attempt.generationInput)
  for (const mode of ['source-intent-background-v1', 'generated-canvas-protected-v2', 'generated-canvas-v1'] as const) {
    const history = structuredClone(saved), pasted = history.items[0]?.attempts.at(-1); assert.ok(pasted)
    pasted.compositionMode = mode
    pasted.sourceIntentProof = { version: 'source-intent-pixels-v1', sourceDigest: 'historical-source', outputDigest: 'historical-pasted', comparedPixels: 100, changedPixels: 0, sourceRect: { left: 0, top: 0, width: 10, height: 10 } }
    await w.replaceState(history)
    const unchanged = contentDigest(w.f.domain.require('run', runId))
    const listing = z.object({ batches: z.array(z.object({ runId: z.string(), wallpaper: z.object({ passed: z.number() }) })) }).parse(await w.f.action('direct-crop-list', {}))
    assert.equal(listing.batches.find(batch => batch.runId === runId)?.wallpaper.passed, 0)
    await assert.rejects(w.f.action('direct-crop-export', { runId, title: 'Reject pasted output' }), /no independently approved|complete generated canvas/)
    await assert.rejects(w.f.action('wallpaper-continue', { runId, operationId: 'reject-retag-' + mode, recompose: { imageVersionId: item.imageVersionId, revision: attempt.revision, mode: 'generated-canvas-v1', reviewPolicy: 'current' } }), /pixel overlays are disabled/)
    assert.equal(contentDigest(w.f.domain.require('run', runId)), unchanged)
  }
  assert.equal(w.requests.length, 1, 'Blocking historical recompose must not dispatch a replacement image')
})

test('a legacy source-intent layout failure retains frozen facts without restarting planning or generation', async t => {
  const w = await sourceWorkflow(t, 'layout-correction'); await w.start()
  const item = w.state().items[0]; assert.ok(item)
  assert.equal(item.status, 'needs-review', w.diagnostics())
  assert.equal(item.reason, 'layout-retry-unavailable'); assert.equal(item.failedStep, 'reviewing')
  assert.equal(w.requests.length, 1); assert.equal(item.edits, 1); assert.equal(item.attempts.length, 1)
  assert.deepEqual(w.replanFields, [])
  const first = item.attempts[0]; assert.ok(first?.review && first.outputId)
  assert.equal(first.review.checks.protection.result, 'violated')
  assert.equal(first.plan.sourceMedium, 'photograph'); assert.equal(first.plan.mode, 'single')
  assert.deepEqual(first.plan.objectRoles?.[0]?.sourceIntent?.preserve, ['Keep the original smile, glasses and clothing.'])
  assert.equal(first.layoutCorrection, undefined); assert.equal(first.sourceIntentProof, undefined)
  assert.ok(w.requests.every(request => !request.mask))
  assert.equal(w.f.repository.list('selection').length, 0)
})

test('the source-only replanner rejects entity replacement and a held legacy layout cannot trigger another generation', async t => {
  const w = await sourceWorkflow(t, 'invalid-replan'); await w.start()
  const item = w.state().items[0]; assert.ok(item)
  assert.equal(item.status, 'needs-review', w.diagnostics())
  assert.equal(item.reason, 'layout-retry-unavailable'); assert.equal(item.failedStep, 'reviewing')
  assert.equal(item.edits, 1); assert.equal(w.requests.length, 1)
  assert.ok(item.attempts[0]?.outputId && item.attempts[0]?.review)
  const editingFields = { imageVersionId: item.attempts[0].plan.imageVersionId, editPrompt: 'Keep the source identities and correct only the observed layout.', reason: 'Preserve the frozen source facts.' }
  assert.equal(wallpaperSourceReplanSchema.safeParse(editingFields).success, true)
  assert.equal(wallpaperSourceReplanSchema.safeParse({ ...editingFields, objectRoles: [] }).success, false)
  assert.deepEqual(w.replanFields, [])
  assert.equal(w.f.repository.list('selection').length, 0)
})

test('the canvas keeps detached delivery evidence and resumes a held intake through the ordinary workflow', async t => {
  const w = await sourceWorkflow(t), runId = await w.start(), run = w.f.domain.require('run', runId)
  const originalState = w.state(), item = originalState.items[0], attempt = item?.attempts.at(-1)
  assert(item?.originalId && attempt?.outputId && attempt.generationOperation)
  const spec = specOf(run), data = dataOf(run)
  const store = async (id: string, input: typeof spec.input, fixed: typeof spec.fixed, status: typeof run.status, checkpoint: typeof data.checkpoint) => {
    const record = runSchema.parse({ ...run, id, status,
      spec: toJson({ ...spec, input, fixed, specDigest: contentDigest({ kind: spec.kind, config: spec.config, input, fixed }) }),
      data: toJson({ ...data, attempts: 1, checkpoint }),
    })
    await w.f.repository.commit({ aggregateId: 'run:' + id, expectedRevision: 0, operationId: id, request: { id }, records: [record], state: { runId: id } })
    return record
  }
  const intake = (id: string) => store(id, { ...spec.input, sourceRunId: id, operationId: id }, { ...spec.fixed, wallpaperNodeIntake: true }, 'completed', {})
  const view = async (sourceRunId: string) => z.object({ runId: z.string(), status: z.string(), state: wallpaperStateSchema, counts: z.record(z.string(), z.number()) })
    .parse(await w.f.action('wallpaper-read', { sourceRunId }))
  const historic = await intake('historic-detached-intake')
  const stageInput = { ...spec.input, workflow: 'wallpaper-node-v1', wallpaperDelivery: true, sourceRunId: historic.id }
  const rejected = { ...item, status: 'rejected', reason: 'subject-overflow:Portrait' }
  await store('historic-detached-review', { ...stageInput, wallpaperNode: 'review', reviewedOutputId: attempt.outputId }, spec.fixed, 'completed',
    { wallpaper: toJson({ ...originalState, sourceRunId: historic.id, items: [rejected] }) })
  const restored = await view(historic.id)
  assert.equal(restored.status, 'completed')
  assert.equal(restored.counts.downloaded, 1)
  assert.equal(restored.counts.rejected, 1)
  assert.equal(restored.state.items[0]?.attempts.at(-1)?.outputId, attempt.outputId)
  assert.equal(restored.state.items[0]?.attempts.at(-1)?.generationOperation, attempt.generationOperation)
  assert.deepEqual(w.f.domain.require('run', historic.id), historic)

  const held = await intake('historic-unstarted-intake')
  assert.equal((await view(held.id)).status, 'paused')
  const resumed = receipt.parse(await w.f.action('wallpaper-control', { runId: held.id, command: 'resume' }))
  await w.f.jobs.drain()
  const continued = await view(held.id)
  assert.equal(continued.runId, resumed.runId)
  assert.equal(continued.state.items[0]?.originalId, item.originalId)
  assert(continued.state.items[0]?.attempts.length)
  assert.deepEqual(w.f.domain.require('run', held.id), held)

  const pending = await intake('historic-pending-intake')
  const unresolved = { ...attempt }
  delete unresolved.outputId; delete unresolved.generatedImageId; delete unresolved.generationFailure
  await store('historic-pending-expansion', { ...stageInput, sourceRunId: pending.id, wallpaperNode: 'expand' }, spec.fixed, 'interrupted',
    { wallpaper: toJson({ ...originalState, sourceRunId: pending.id, items: [{ ...item, status: 'rendering', attempts: [unresolved] }] }) })
  const requestsBeforeResume = w.requests.length
  await assert.rejects(w.f.action('wallpaper-control', { runId: pending.id, command: 'resume' }), /saved generation receipt/)
  assert.equal(w.requests.length, requestsBeforeResume)
})
