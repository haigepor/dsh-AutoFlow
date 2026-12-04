/** Real rendering, storage and request routing with explicit isolated model and image-provider responses. */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { writeFile, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import sharp from 'sharp'
import { z } from 'zod'
import { Context } from '@deepseek-ai/cordis'
import LlmRuntime, { type ImageGenerationTask, type ImageGenerationTaskId } from '@deepseek-ai/dsh-llm'
import { brandString } from '@deepseek-ai/dsh-brand'
import LocalAttachmentStore from '../../../../packages/attachment/attachment-local/src/index.ts'
import { useHistoricalWallpaperCpu, serviceFixture, registerFixtureImageCatalog } from './helpers/service-fixture.ts'
import { dataOf, specOf, toJson } from '../src/host/runtime.ts'
import { runSchema } from '../src/shared/model.ts'
import { wallpaperDirectReviewPrompt } from '../src/shared/wallpaper-edit-prompts.ts'
import { wallpaperSettingsSchema, wallpaperStateSchema, wallpaperReviewKeys, wallpaperVerdict, wallpaperReviewOutputSchema, wallpaperSourceReviewV4Schema, wallpaperReworkCount } from '../src/shared/wallpaper.ts'
import { applyWallpaperSourceReview } from '../src/host/wallpaper-review.ts'
import { wallpaperGenerationAlignment } from '../src/media/wallpaper-alignment.ts'
import { renderWallpaper } from '../src/media/wallpaper-render.ts'
import { realWallpaperEdgeEvidence, realWallpaperEdgeDetail } from './helpers/wallpaper-edge-real.ts'
import { contentDigest } from '../src/domain/repository.ts'
import { MediaError } from '../src/media/index.ts'
import { wallpaperFixtureResponse } from './helpers/wallpaper-response.ts'
import { resolveWallpaperProcessing } from '../src/shared/wallpaper-policy.ts'

for (const mode of ['recover', 'framing-limit', 'real-response', 'whole-canvas-review', 'whole-canvas-clarity', 'authorized-repair', 'authorized-repair-placement', 'authorized-repair-clock', 'authorized-repair-budget', 'authorized-repair-ratio', 'authorized-repair-ratio-large', 'pre-review-repair', 'pre-review-placement', 'pre-review-resolution', 'pre-review-resume', 'pre-review-diagnostics', 'pre-review-alignment', 'pre-review-alignment-reject', 'pre-review-boundary', 'pre-review-boundary-failure'] as const) test(`saved source-edge repair ${mode} retains its frozen composition and independent acceptance`, async () => {
  const placementRepair = mode === 'authorized-repair-placement' || mode === 'pre-review-placement'
  const newOrder = mode.startsWith('pre-review'), authorized = mode.startsWith('authorized-repair') || newOrder, wholeCanvas = mode.startsWith('whole-canvas') || authorized
  const localized = mode.startsWith('pre-review-boundary')
  const f = await serviceFixture(undefined, { maxVisionCalls: 30, maxImportBytes: 8_000_000 }), context = new Context()
  const attachments = new LocalAttachmentStore(context, { dshHome: f.root }), llm = new LlmRuntime(context)
  registerFixtureImageCatalog(context, llm, 'autoflow-codex', ['isolated-edit-model'])
  useHistoricalWallpaperCpu(f)
  if (mode === 'pre-review-diagnostics') f.service.config.wallpaper.decision = wallpaperSettingsSchema.parse({ decision: { enabled: true } }).decision
  if (localized) f.service.config.wallpaper.processing = resolveWallpaperProcessing({ ...f.service.config.wallpaper.processing, acceptance: { version: 'practical-v2' }, subjectSafety: { version: 'fixed-safe-v1', coordinateTolerancePixels: 1 }, detailReview: undefined })
  if (mode === 'pre-review-boundary-failure') f.service.config.wallpaper.decision = wallpaperSettingsSchema.parse({ decision: { enabled: false } }).decision
  if (mode.startsWith('pre-review-boundary')) { f.service.config.limits.maxReferenceImages = 8; f.service.config.wallpaper.sourceFrameRepair = wallpaperSettingsSchema.parse({ sourceFrameRepair: { enabled: true } }).sourceFrameRepair }
  if (authorized) f.service.config.wallpaper.repairPolicy = { version: 'subject-repair-v1', mode: 'repair-when-needed', maxRepeatedDefects: 2 }
  if (mode === 'authorized-repair-clock') f.service.config.wallpaper.processing = wallpaperSettingsSchema.parse({ processing: { acceptance: { version: 'strict-v1' }, sourcePreservation: false, clockContrast: {} } }).processing
  f.host.attachments = attachments; f.host.llm = llm
  f.service.config.wallpaper.imageModel = 'isolated-edit-model'
  if (mode === 'framing-limit' || wholeCanvas) f.service.config.wallpaper.maxEditsPerImage = authorized && !mode.startsWith('pre-review-alignment') && !mode.startsWith('pre-review-boundary') ? 2 : 1
  const width = 941, height = 1672, pixels = Buffer.alloc(width * height * 3)
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const index = (y * width + x) * 3
    pixels[index] = Math.floor(x / 100) % 2 ? 190 : 40
    pixels[index + 1] = Math.floor(y / 170) % 2 ? 180 : 60
    pixels[index + 2] = Math.floor((x + y) / 90) % 2 ? 120 : 220
    if (authorized && y < height * 0.34) for (let channel = 0; channel < 3; channel++) pixels[index + channel] = Math.round(pixels[index + channel]! * 0.25)
  }
  const original = await sharp(pixels, { raw: { width, height, channels: 3 } }).png().toBuffer(), sourcePath = join(f.root, 'edge-source.png')
  await writeFile(sourcePath, original)
  const generations = new Map<string, ImageGenerationTask>(), prompts: string[] = [], operations: string[] = []
  let reviews = 0, failedReview = false, receiptReads = 0
  llm.getImageGeneration = async handle => {
    receiptReads++
    const task = generations.get(handle.id)
    if (!task) throw Object.assign(new Error('No isolated generation'), { code: 'IMAGE_GENERATION_NOT_FOUND' })
    return task
  }
  llm.startImageGeneration = async request => {
    assert.equal(request.references.length, localized ? 2 : 1, 'The current positioned master retains its independent original appearance crop')
    assert.ok(request.mask); assert.equal(generations.has(request.id), false)
    prompts.push(request.prompt)
    const input = await attachments.readImage(request.references[0]!)
    assert.equal((await sharp(input.data).stats()).isOpaque, true, 'The complete canvas extent remains visible')
    if (localized) {
      const canvas = await sharp(input.data).metadata(), appearance = await attachments.readImage(request.references[1]!)
      assert.ok(canvas.width && canvas.height)
      assert.ok(Math.abs(canvas.width - canvas.height * 1845 / 3280) <= 1, 'Attachment normalization retains the complete target aspect within one input pixel')
      const crop = { left: Math.floor(0.2 * width), top: Math.floor(0.18 * height), width: Math.ceil(0.8 * width) - Math.floor(0.2 * width), height: Math.ceil(0.97 * height) - Math.floor(0.18 * height) }
      assert.ok((await sharp(appearance.data).removeAlpha().raw().toBuffer()).equals(await sharp(original).extract(crop).removeAlpha().raw().toBuffer()), 'Appearance evidence contains only the original subject pixels, not a previously rendered candidate')
    }
    const maskChunks: Uint8Array[] = []
    for await (const chunk of attachments.readFileStream(request.mask)) maskChunks.push(chunk)
    const rgb = await sharp(input.data).resize(1845, 3280).removeAlpha().png().toBuffer()
    const canvas = await sharp(rgb).joinChannel(await sharp(Buffer.concat(maskChunks)).extractChannel('alpha').resize(1845, 3280, { kernel: 'nearest' }).raw().toBuffer(), { raw: { width: 1845, height: 3280, channels: 1 } }).png().toBuffer()
    const output = generations.size === 0 ? localized ? rgb : mode.startsWith('authorized-repair-ratio') || mode === 'pre-review-resolution' ? await sharp(original).resize(mode === 'authorized-repair-ratio' || mode === 'pre-review-resolution' ? 928 : 500, 1695).png().toBuffer() : mode === 'authorized-repair-clock' ? await sharp(original).composite([{ input: await sharp({ create: { width, height: Math.ceil(height * 0.34), channels: 3, background: '#ffffff' } }).png().toBuffer(), left: 0, top: 0 }]).png().toBuffer() : original : await sharp({ create: { width: 1845, height: 3280, channels: 3, background: generations.size === 1 ? '#31402e' : '#829779' } }).composite([{ input: canvas }]).png().toBuffer()
    const directOutput = (mode === 'pre-review-repair' || mode === 'pre-review-placement') && generations.size > 0 ? await sharp(output).composite([{ input: await sharp({ create: { width: 20, height: 20, channels: 3, background: '#0000ff' } }).png().toBuffer(), left: 900, top: 1500 }]).png().toBuffer() : output
    const providerOutput = newOrder ? await sharp(directOutput).png({ compressionLevel: localized ? 6 : generations.size === 0 ? 0 : 1 }).toBuffer() : directOutput
    const file = await attachments.saveFile({ data: providerOutput, name: 'isolated-result.png' }), [preview] = await attachments.saveImages([{ data: providerOutput, mediaType: 'image/png' }])
    const task: ImageGenerationTask = { id: request.id, provider: request.provider, model: request.model, taskId: brandString<ImageGenerationTaskId>('isolated-' + generations.size), state: 'succeeded', images: [{ original: file, preview: preview! }] }
    generations.set(request.id, task); return task
  }
  const send = f.http.request.bind(f.http)
  f.http.request = async (url, request) => {
    if (!url.startsWith('https://vision.example.test')) return send(url, request)
    const messages = z.object({ messages: z.array(z.object({ role: z.string(), content: z.unknown() })) }).parse(JSON.parse(Buffer.from(request.body!).toString('utf8'))).messages
    const content = z.array(z.object({ text: z.string().optional() }).passthrough()).parse(messages.find(row => row.role === 'user')!.content)
    const descriptor = JSON.parse(content[0]!.text!)
    const input = z.object({ input: z.object({ operation: z.string(), images: z.array(z.object({ imageVersionId: z.string(), role: z.string() })), usage: z.record(z.string(), z.unknown()) }) }).parse(descriptor).input
    if (mode === 'pre-review-boundary-failure' && input.usage.boundaryReview !== undefined) throw new MediaError('remote-request-failed', 'reviewing', false, 'Isolated boundary transport failure.', 'Retry the saved boundary review.')
    if (mode === 'pre-review-resume' && input.operation === 'wallpaper-review' && !failedReview) { failedReview = true; throw new MediaError('vision-image-digest-mismatch', 'wallpaper-vision', false, 'The wallpaper source does not match its saved digest.', 'Restore the saved source before continuing.') }
    const source = input.images.find(image => image.role === 'wallpaper-original')!, final = input.images.find(image => image.role === 'actual-wallpaper')
    const detail = input.images.find(image => image.role === 'wallpaper-original-detail-only')
    const edgeDetail = detail && input.usage.concerns !== undefined
    operations.push(input.operation === 'wallpaper-plan' && edgeDetail ? 'detail' : input.operation)
    if (mode === 'pre-review-diagnostics' && input.operation === 'wallpaper-decision') {
      const decision = z.object({ decision: z.object({ planRevision: z.number(), concerns: z.array(z.object({ id: z.string(), scope: z.string().optional() })), allowedActions: z.array(z.string()) }) }).parse(input.usage).decision
      assert.ok(final, 'Decision receives saved native output pixels')
      assert.ok(decision.allowedActions.includes('retry_saved_review'))
      assert.ok(!decision.allowedActions.includes('query_saved_generation'))
      const response = { version: 'wallpaper-decision-v2', imageVersionId: source.imageVersionId, planRevision: decision.planRevision,
        findings: decision.concerns.map(concern => ({ concernId: concern.id, scope: concern.scope ?? 'subject', classification: concern.scope === 'technical' ? 'technical-failure' : 'frame-truncation', blocking: true, reason: 'Invalid review JSON does not establish an image quality defect.', evidenceImageVersionIds: [source.imageVersionId, final.imageVersionId] })),
        sourceExtent: { extent: 'cut-off', reason: 'Original edge fact remains recorded.' }, action: { kind: 'retry_saved_review' }, reason: 'Review the same saved pixels with corrected fields.' }
      return { status: 200, headers: { 'content-type': 'application/json' }, bytes: Buffer.from(JSON.stringify({ choices: [{ message: { content: JSON.stringify(response) }, finish_reason: 'stop' }] })) }
    }
    const { placement: _savedPlacement, ...savedObservation } = realWallpaperEdgeEvidence.plan
    const noFrameCrop = mode.startsWith('pre-review-alignment') || mode.startsWith('pre-review-boundary')
    const vineRect = { x: 0.2, y: 0.18, width: 0.6, height: noFrameCrop ? 0.79 : 0.82 }
    const potRect = { x: 0.35, y: 0.25, width: 0.3, height: 0.3 }
    const observation = mode === 'real-response' ? { ...savedObservation, imageVersionId: source.imageVersionId } : { version: 1, imageVersionId: source.imageVersionId, mode: 'single', subject: 'An isolated vine touching the bottom frame.', evidence: 'Scripted source observation.', priorities: [], anchors: [], truncations: ['The vine continues across the bottom source edge.'], uncertainties: [],
      ...(authorized ? { objectRoles: [{ entityId: 'vine', name: 'Vine', role: 'primary', evidence: 'The primary plant.', rect: vineRect, sourceEdges: noFrameCrop ? [] : ['bottom'], ...(localized ? { safetyClass: 'general' } : {}) }, { entityId: 'pot', name: 'Pot', role: 'critical-part', evidence: 'Required supporting structure for the vine.', rect: potRect, sourceEdges: [] }, ...(mode.startsWith('pre-review-boundary') ? [
        { entityId: 'top-left-prop', name: 'Top-left prop', role: 'supporting', evidence: 'Background prop at the original corner.', rect: { x: 0, y: 0, width: 0.1, height: 0.1 }, sourceEdges: ['top', 'left'] },
        { entityId: 'top-right-prop', name: 'Top-right prop', role: 'supporting', evidence: 'Background prop at the original corner.', rect: { x: 0.9, y: 0, width: 0.1, height: 0.1 }, sourceEdges: ['top', 'right'] },
        { entityId: 'bottom-left-prop', name: 'Bottom-left prop', role: 'supporting', evidence: 'Background prop at the original corner.', rect: { x: 0, y: 0.9, width: 0.1, height: 0.1 }, sourceEdges: ['bottom', 'left'] },
        { entityId: 'bottom-right-prop', name: 'Bottom-right prop', role: 'supporting', evidence: 'Background prop at the original corner.', rect: { x: 0.9, y: 0.9, width: 0.1, height: 0.1 }, sourceEdges: ['bottom', 'right'] },
      ] : [])] } : {}),
      regions: [{ name: 'Vine', ...(authorized ? { entityId: 'vine' } : {}), role: 'subject', rect: vineRect }, { name: 'Pot', ...(authorized ? { entityId: 'pot' } : {}), role: 'critical', rect: potRect }], reason: 'Keep the source pixels and leave room for the trailing edge.', editPrompt: 'Continue the existing vine naturally below the saved source edge without changing visible leaves or the pot.' }
    if (mode.startsWith('pre-review-alignment') || mode.startsWith('pre-review-boundary')) observation.truncations = []
    let result: object = observation
    if (input.operation === 'wallpaper-plan' && edgeDetail) {
      const { truncations: _truncations, ...updated } = observation
      const concerns = z.array(z.object({ id: z.string() })).parse(input.usage.concerns)
      const sourceRegion = { x: 0.2, y: 0.9, width: 0.2, height: 0.1 }
      result = mode === 'real-response' ? realWallpaperEdgeDetail(source.imageVersionId, z.array(z.object({ imageVersionId: z.string(), sourceRect: z.object({ x: z.number(), y: z.number(), width: z.number(), height: z.number() }).optional() })).parse(input.usage.imageRepresentations)) : { version: 'wallpaper-plan-detail-v5', imageVersionId: source.imageVersionId, protectedSubjectExtent: { extent: 'cut-off', reason: 'The original vine crosses the bottom frame.', evidenceImageVersionIds: [detail.imageVersionId] }, backgroundTruncations: [], edgeRepair: { classification: 'edge-continuation', edges: ['bottom'], concernIds: concerns.map(concern => concern.id), sourceRegion, evidenceImageVersionIds: [detail.imageVersionId], reason: 'The connection and leaf direction are visible at the source edge.', instruction: 'Extend the same vine to a natural endpoint below the original frame; preserve the existing leaves.' }, findings: concerns.map(concern => ({ concernId: concern.id, result: 'resolved', scope: 'subject', classification: 'edge-continuation', blocking: false, sourceRegion, reason: 'The repair target is localized, not already complete.', evidenceImageVersionIds: [detail.imageVersionId] })), retainedUncertainties: [], observation: updated }
    } else if (input.operation === 'wallpaper-review') {
      if (newOrder) {
        if (input.usage.composition !== undefined) {
          z.object({ mode: z.literal('generated-canvas-v1'), nativeSourceRestored: z.literal(false) }).parse(input.usage.composition)
          assert.match(String(messages[0]?.content), /(?:不能仅因像素变化|允许整组等比变换与授权重绘)/)
        }
        assert.ok(final)
        const delivered = f.domain.require('imageVersion', final.imageVersionId)
        assert.deepEqual([delivered.geometry.width, delivered.geometry.height], [1845, 3280], 'Independent review observes the complete delivered pixels after ordinary resampling')
      }
      if (!authorized) assert.equal(z.object({ classification: z.string() }).parse(input.usage.edgeRepair).classification, 'edge-continuation')
      if (wholeCanvas && !authorized && reviews === 1) {
        const views = z.array(z.object({ sourceImageVersionId: z.string().optional(), sourceRect: z.object({ width: z.number(), height: z.number() }).optional() }).passthrough()).parse(input.usage.imageRepresentations)
        const detail = views.find(view => view.sourceImageVersionId === final!.imageVersionId)
        assert.ok(detail?.sourceRect && detail.sourceRect.width < 0.8 && detail.sourceRect.height < 0.8, 'Known output bounds produce a native foreground crop, not another reduced full-frame view')
      }
      const failed = (++reviews <= 1 || mode === 'authorized-repair-budget') && !mode.startsWith('authorized-repair-ratio') && mode !== 'authorized-repair-clock' && mode !== 'pre-review-resolution' && mode !== 'pre-review-resume' && mode !== 'pre-review-alignment', failedKey = placementRepair || localized ? 'protection' : mode === 'whole-canvas-clarity' ? 'clarity' : 'background', failedReason = failedKey === 'clarity' ? 'The actual subject edges are blurred.' : 'The editable background has a visible seam.'
      result = { reviewVersion: wholeCanvas ? 'wallpaper-review-source-v4' : 'wallpaper-review-source-v2', ...(wholeCanvas ? { actualLayout: { imageVersionId: final!.imageVersionId, regions: [{ name: 'Whole vine', ...(authorized ? { entityId: 'vine' } : {}), role: 'subject', scope: 'core', rect: (placementRepair || mode.startsWith('pre-review-boundary')) && failed ? { x: 0.01, y: 0.1, width: 0.98, height: 0.88 } : { x: 0.3, y: 0.4, width: 0.4, height: 0.2 } }, { name: 'Pot', ...(authorized ? { entityId: 'pot' } : {}), role: 'critical', scope: 'core', rect: { x: 0.35, y: 0.5, width: 0.2, height: 0.1 } }] }, sourceCorrespondence: { result: 'satisfied', reason: 'Same visible structure' } } : {}), sourceRepair: { result: 'satisfied', reason: 'Scripted independent edge-completion observation.' }, subject: observation.subject, styleResults: [], checks: { ...Object.fromEntries([...wallpaperReviewKeys, 'clarity'].map(key => [key, { result: failed && key === failedKey ? 'violated' : 'satisfied', reason: failed && key === failedKey ? failedReason : 'Scripted actual-pixel observation.' }])) }, issues: failed ? [{ kind: failedKey === 'protection' ? 'layout' : failedKey === 'clarity' ? 'preservation' : 'background', ...(wholeCanvas ? { check: failedKey, code: 'other', ...(authorized ? { evidence: { kind: failedKey === 'protection' ? 'safe-area-overflow' : failedKey === 'clarity' ? 'detail-loss' : 'background-artifact', entityIds: failedKey === 'background' ? [] : ['vine'], imageVersionId: final!.imageVersionId, outputRect: { x: 0.01, y: 0.1, width: 0.98, height: 0.88 } } } : {}) } : {}), reason: failedReason }] : [], subjectIntegrity: { mode: 'single', source: { extent: 'cut-off', reason: 'Original frame damage stays recorded.', imageVersionId: source.imageVersionId }, output: { extent: 'complete', reason: 'The scripted completed edge is visible.', imageVersionId: final!.imageVersionId }, task: { result: 'satisfied', reason: 'Existing source content is preserved.' } } }
      if (localized) result = { reviewVersion: 'wallpaper-review-source-v4', protocol: 'practical-v1', sourceImageVersionId: source.imageVersionId, outputImageVersionId: final!.imageVersionId, subject: observation.subject, mode: 'single', actualLayout: { regions: [
        { entityId: 'vine', name: 'Whole vine', role: 'subject', scope: 'core', rect: failed ? { x: 0.01, y: 0.1, width: 0.98, height: 0.88 } : { x: 0.3, y: 0.36, width: 0.4, height: 0.4 } },
        { entityId: 'pot', name: 'Pot', role: 'critical', scope: 'core', rect: { x: 0.35, y: 0.5, width: 0.2, height: 0.1 } },
      ] }, defects: [], uncertainties: [], sourceMeasurements: { sourceImageVersionId: source.imageVersionId, measurements: [{ entityId: 'vine', result: 'measured', rect: vineRect, reason: 'Independent original plant outline.' }, { entityId: 'pot', result: 'measured', rect: potRect, reason: 'Independent original pot outline.' }] } }
      if (mode === 'pre-review-boundary' && input.usage.boundaryReview !== undefined) {
        assert.deepEqual(input.images.slice(0, 2).map(image => image.role), ['actual-wallpaper', 'wallpaper-original'])
        assert.ok(input.images.slice(2).some(image => image.role === 'actual-wallpaper-detail-only'), 'Boundary review receives actual local output pixels')
        assert.ok(input.images.length <= 10, 'Local details stay within the configured provider capacity')
        assert.ok(input.usage.layoutCoordinates)
      }
    }
    if (mode === 'pre-review-diagnostics' && reviews === 1 && input.operation === 'wallpaper-review') {
      const malformed = wallpaperSourceReviewV4Schema.parse(result)
      delete malformed.actualLayout.regions[0]!.entityId
      result = malformed
    }
    return { status: 200, headers: { 'content-type': 'application/json' }, bytes: Buffer.from(JSON.stringify({ choices: [{ message: { content: JSON.stringify(wallpaperFixtureResponse(descriptor, result, f.repository.list('imageVersion'))) }, finish_reason: 'stop' }] })) }
  }
  try {
    await f.service.initialize()
    let release!: () => void
    const ready = new Promise<void>(resolve => { release = resolve })
    const startJob = f.jobs.start
    f.jobs.start = spec => startJob({ ...spec, run: handle => {
      let hooks: ReturnType<typeof spec.run> | undefined, cancelled = false
      return { cancel: () => { cancelled = true; hooks?.cancel() }, done: ready.then(() => { hooks = spec.run(handle); if (cancelled) hooks.cancel(); return hooks.done }) }
    } })
    const start = z.object({ runId: z.string() }).parse(await f.action('direct-crop-start', { operationId: 'edge-pipeline', name: 'Isolated edge completion', source: { kind: 'local', files: [{ path: sourcePath, name: 'edge-source.png' }] } }))
    try {
      {
      const created = f.domain.require('run', start.runId), spec = specOf(created)
      const prompts = authorized ? z.record(z.string(), z.json()).parse(spec.fixed.prompts) : { ...z.record(z.string(), z.json()).parse(spec.fixed.prompts), review: { version: 'wallpaper-review-source-v2', text: wallpaperDirectReviewPrompt } }
      // Historical composition policies remain frozen; ordinary resizing never restores the retired enhancement executor.
      const { reviewOrder: _reviewOrder, finalReviewPolicy: _finalReviewPolicy, completeCanvasPolicy: _completeCanvasPolicy, ...legacyFixed } = spec.fixed
      const fixed = localized ? spec.fixed : { ...legacyFixed, ...(newOrder ? { reviewOrder: 'generation-before-resolution-v1' } : {}), ...(!authorized ? { prompts, promptDigest: contentDigest(prompts), directPolicy: { version: 'source-faithful-v2', promptDigest: contentDigest(prompts) } } : {}) }
      const recorded = runSchema.parse({ ...created, spec: toJson({ ...spec, fixed, specDigest: contentDigest({ kind: spec.kind, config: spec.config, input: spec.input, fixed }) }) })
      const aggregateId = 'run:' + created.id
      await f.repository.commit({ aggregateId, expectedRevision: f.repository.manifest(aggregateId)!.revision, operationId: 'freeze-historical-canvas-policy', request: {}, records: [recorded], state: { runId: created.id } })
      }
    } finally { f.jobs.start = startJob; release() }
    await f.jobs.drain()
    let completedRunId = start.runId
    if (mode === 'pre-review-resume') {
      const failedItem = wallpaperStateSchema.parse(dataOf(f.domain.require('run', start.runId)).checkpoint.wallpaper).items[0]!
      assert.equal(failedItem.errorCode, 'vision-image-digest-mismatch', failedItem.reason)
      assert.equal(failedItem.attempts[0]?.generation !== undefined, true)
      assert.ok(failedItem.attempts[0]?.generatedImageId, 'The complete provider image survives a failed delivered-pixel review')
      assert.ok(failedItem.attempts[0]?.outputId, 'The unapproved delivered candidate survives for review recovery')
      assert.equal(failedItem.attempts[0]?.preResolutionReview, undefined, 'Saved candidates are not marked reviewed')
      const readsBeforeResume = receiptReads
      completedRunId = z.object({ runId: z.string() }).parse(await f.action('wallpaper-continue', { runId: start.runId, operationId: 'resume-saved-generation' })).runId
      await f.jobs.drain()
      assert.equal(receiptReads, readsBeforeResume, 'Review recovery reads saved native pixels without querying generation again')
      assert.equal(specOf(f.domain.require('run', completedRunId)).fixed.finalReviewPolicy, undefined, 'Continuing an old task does not silently opt into a new final-review policy')
      assert.equal(dataOf(f.domain.require('run', completedRunId)).budget.vision, 1, 'The child continuation accounts for its one actual review call')
    }
    const run = f.domain.require('run', completedRunId), item = wallpaperStateSchema.parse(dataOf(run).checkpoint.wallpaper).items[0]!
    assert.ok(item.attempts[0], JSON.stringify({ status: item.status, reason: item.reason, errorCode: item.errorCode, issues: f.repository.list('request').filter(row => row.state === 'outcome-unknown').map(row => z.object({ diagnostics: z.object({ issues: z.array(z.string()) }).optional() }).parse(row.data).diagnostics?.issues) }))
    assert.equal(specOf(run).fixed.resolutionPolicy, 'resize-only-v1')
    const frozen = wallpaperSettingsSchema.parse(specOf(run).fixed.wallpaper)
    assert.equal(frozen.clarity, undefined)
    assert.equal(frozen.backgroundResolution, undefined, 'Legacy editable enhancement preferences do not enable inference in a new task')
    assert.ok(item.attempts.every(attempt => !attempt.preResolutionReview && !attempt.postResolutionReview && !attempt.backgroundResolution))
    for (const attempt of item.attempts) {
      if (!attempt.review || !attempt.outputId) continue
      if ('subjectIntegrity' in attempt.review) assert.equal(attempt.review.subjectIntegrity.output.imageVersionId, attempt.outputId)
      if ('actualLayout' in attempt.review) assert.equal(attempt.review.actualLayout.imageVersionId, attempt.outputId)
    }
    if (mode === 'pre-review-diagnostics') {
      const request = f.repository.list('request').find(record => record.runId === start.runId && record.state === 'outcome-unknown' && z.object({ bundle: z.object({ operation: z.literal('wallpaper-review') }) }).safeParse(record.data).success)!
      const diagnostics = z.object({ diagnostics: z.object({ modelOutput: z.unknown(), issues: z.array(z.string()) }), error: z.object({ code: z.literal('vision-invalid-output') }) }).parse(request.data)
      assert.ok(diagnostics.diagnostics.modelOutput)
      assert.ok(diagnostics.diagnostics.issues.some(path => path.includes('entityId')), JSON.stringify(diagnostics.diagnostics.issues))
      assert.ok(item.attempts[0]?.generatedImageId)
      assert.ok(item.attempts[0]?.outputId)
      assert.equal(item.attempts[0]?.preResolutionReview, undefined)
      assert.equal(wallpaperReworkCount(item), 0, 'Same-native review retry does not consume an image rework')
      assert.deepEqual(item.decisions?.map(record => record.response?.action.kind), ['retry_saved_review'])
      assert.equal(dataOf(run).budget.vision, dataOf(run).requestIds.length, 'Each actual review retry consumes its own vision budget')
      assert.equal(receiptReads, 2, 'Recovery does not query a receipt whose native pixels are already saved')
    }
    if (mode === 'pre-review-boundary-failure') {
      const attempt = item.attempts.at(-1)!
      assert.equal(item.status, 'technical-failed')
      assert.ok(attempt.generatedImageId)
      assert.ok(attempt.review, 'The base review survives an auxiliary failure')
      assert.equal(attempt.preResolutionReview, undefined)
      assert.ok(attempt.outputId, 'Failed auxiliary review retains the unapproved delivery pixels')
      assert.equal(attempt.boundaryReview?.status, 'failed')
      assert.equal(attempt.boundaryReview.errorCode, 'remote-request-failed')
      assert.equal(attempt.backgroundResolution, undefined)
      assert.equal(generations.size, 1)
      assert.equal(f.repository.list('selection').length, 0)
      return
    }
    if (mode.startsWith('pre-review-alignment') || mode.startsWith('pre-review-boundary')) {
      const final = item.attempts.at(-1)!
      const expected = JSON.parse(await readFile(new URL('./fixtures/wallpaper-layout-recovery.expected.json', import.meta.url), 'utf8'))
      const { superResolution: _retiredEnhancement, model: _retiredModel, ...expectedState } = expected[mode]
      if (localized) assert.equal(final.generationAlignment?.result, 'not-detected', 'The current positioned master retains its verified source layout')
      assert.deepEqual({ status: item.status, edits: item.edits, generations: generations.size, nativeReviews: reviews,
        correlationIsDiagnostic: final.generationAlignment?.result !== 'not-detected', boundaryReview: final.boundaryReview?.status === 'completed' }, { ...expectedState, ...(localized ? { correlationIsDiagnostic: false } : {}) }, JSON.stringify({ reason: item.reason, errorCode: item.errorCode }))
      assert.equal(final.backgroundResolution, undefined)
    }
    if (mode === 'pre-review-alignment-reject') {
      assert.equal(item.status, 'needs-review'); assert.equal(item.edits, 1)
      assert.equal(reviews, 1, 'The final edit retains its reserved delivered-pixel review despite low correlation')
      assert.notEqual(item.attempts[0]!.generationAlignment?.result, 'not-detected')
      assert.ok(item.attempts[0]!.outputId)
      assert.equal(item.attempts[0]!.preResolutionReview, undefined)
      assert.equal(item.attempts[0]!.backgroundResolution, undefined)
      assert.equal(f.repository.list('selection').length, 0, 'A rejected complete delivery remains unqualified')
      return
    }
    if (mode === 'pre-review-placement') {
        const final = item.attempts.at(-1)!
        assert.equal(item.status, 'passed', 'The complete provider output receives independent acceptance without an old-scene overlay')
        assert.equal(final.review?.checks.protection.result, 'satisfied')
        assert.equal(final.review?.checks.background.result, 'satisfied')
        assert.equal(generations.size, 2)
        assert.equal(reviews, 2, 'Each generated candidate receives one complete delivery review')
        assert.equal(f.repository.list('selection').length, 1)
        assert.equal(final.layoutCorrection?.version, 'candidate-placement-v1')
        assert.ok(final.review && 'actualLayout' in final.review)
        assert.equal(final.review.actualLayout.imageVersionId, final.outputId, 'Review inspects the delivered provider canvas without restoring an older scene')
        const output = f.domain.require('imageVersion', final.outputId!), generated = f.domain.require('imageVersion', final.generatedImageId!)
        assert.ok((await sharp(await f.files.read(output.blob)).removeAlpha().raw().toBuffer()).equals(await sharp(await f.files.read(generated.blob)).resize(1845, 3280, { fit: 'fill' }).toColourspace('srgb').removeAlpha().raw().toBuffer()), 'The reviewed delivery retains every provider pixel through ordinary resizing')
        return
    }
    if (newOrder) {
      assert.equal(item.status, 'passed', item.reason)
      assert.equal(z.object({ version: z.literal('style-brief-v3') }).parse(specOf(run).fixed.generationPromptPolicy).version, 'style-brief-v3')
      assert.deepEqual(item.attempts[0]!.generationInput?.references.map(reference => reference.role), localized ? ['canvas', 'subject-detail'] : ['canvas'])
      assert.equal(reviews, mode === 'pre-review-repair' || mode.startsWith('pre-review-boundary') || mode === 'pre-review-diagnostics' ? 2 : 1)
      assert.equal(generations.size, mode === 'pre-review-repair' ? 2 : 1)
      const final = item.attempts.at(-1)!
      assert.equal(final.compositionMode, 'generated-canvas-v1')
      assert.ok(final.review && 'actualLayout' in final.review)
      assert.equal(final.review.actualLayout.imageVersionId, final.outputId)
      const output = f.domain.require('imageVersion', final.outputId!), generated = f.domain.require('imageVersion', final.generationCanvasCrop?.croppedId ?? final.generatedImageId!)
      assert.ok((await sharp(await f.files.read(output.blob)).removeAlpha().raw().toBuffer()).equals(await sharp(await f.files.read(generated.blob)).resize(1845, 3280, { fit: 'fill' }).toColourspace('srgb').removeAlpha().raw().toBuffer()), 'Delivered pixels are ordinary resampling of the complete saved provider canvas')
      if (mode === 'pre-review-resolution') {
        const crop = final.generationCanvasCrop!
        assert.deepEqual([crop.sourceWidth, crop.sourceHeight, crop.left, crop.top, crop.width, crop.height], [928, 1695, 0, 23, 928, 1649])
      }
      if (mode === 'pre-review-alignment') assert.notEqual(final.generationAlignment?.result, 'not-detected', 'A semantic review can accept legitimate whole-canvas changes despite the diagnostic signal')
      if (mode === 'pre-review-boundary') assert.ok('criticalDetail' in final.review && final.review.criticalDetail?.requestId.endsWith(':safety-crops'))
      if (mode === 'pre-review-repair') {
        const output = f.domain.require('imageVersion', final.outputId!)
        const pixel = await sharp(await f.files.read(output.blob)).extract({ left: 900, top: 1500, width: 1, height: 1 }).removeAlpha().raw().toBuffer()
        assert.deepEqual([...pixel], [0, 0, 255], 'The model result remains visible inside the placed original instead of being pasted over')
      }
      assert.equal(operations.filter(operation => operation === 'wallpaper-review').length, reviews, 'Only actual full-delivery and localized review calls consume review budget')
      return
    }
    if (mode === 'framing-limit') {
      assert.equal(item.status, 'needs-review'); assert.equal(item.edits, 1); assert.equal(generations.size, 1); assert.equal(reviews, 0)
      assert.equal(item.attempts.at(-1)?.generationAlignment?.result, 'reframed-source')
      assert.ok(item.attempts.at(-1)?.generatedImageId); assert.equal(item.attempts.at(-1)?.outputId, undefined); assert.equal(f.repository.list('selection').length, 0)
      assert.deepEqual(operations, ['wallpaper-plan', 'detail'])
      return
    }
    if (mode.startsWith('authorized-repair-ratio')) {
      assert.equal(item.status, 'passed', item.reason)
      assert.equal(reviews, 1); assert.deepEqual(operations, ['wallpaper-plan', 'wallpaper-review'])
      assert.ok(item.attempts[0]!.generatedImageId, 'Original model output is retained')
      if (mode === 'authorized-repair-ratio') {
        assert.equal(item.edits, 1); assert.equal(generations.size, 1)
        const crop = item.attempts[0]!.generationCanvasCrop!
        assert.deepEqual([crop.sourceWidth, crop.sourceHeight, crop.left, crop.top, crop.width, crop.height], [928, 1695, 0, 23, 928, 1649])
        assert.notEqual(crop.croppedId, crop.originalId)
        assert.equal(item.attempts[0]!.backgroundResolution, undefined)
        const delivered = f.domain.require('imageVersion', item.attempts[0]!.outputId!), cropped = f.domain.require('imageVersion', crop.croppedId)
        assert.ok((await sharp(await f.files.read(delivered.blob)).removeAlpha().raw().toBuffer()).equals(await sharp(await f.files.read(cropped.blob)).resize(1845, 3280, { fit: 'fill' }).toColourspace('srgb').removeAlpha().raw().toBuffer()), 'Aspect correction uses the saved crop and ordinary resizing without inferred detail')
      } else {
        assert.equal(item.edits, 2); assert.equal(generations.size, 2)
        assert.equal(item.attempts[0]!.generationCanvasCrop, undefined)
        assert.equal(item.attempts[0]!.backgroundResolution, undefined, 'Large aspect errors stop before delivery processing')
        assert.match(prompts[1]!, /canvasAspectFailure/)
      }
      return
    }
    if (authorized) {
      assert.equal(operations.includes('detail'), false, 'Known source truncation proceeds directly to candidate production')
      assert.equal(item.edits, 2, JSON.stringify({ status: item.status, reason: item.reason, errorCode: item.errorCode, operations, attempts: item.attempts.map(row => ({ checks: row.checks, generationAlignment: row.generationAlignment, backgroundResolution: row.backgroundResolution })) })); assert.equal(generations.size, 2); assert.equal(reviews, 2, JSON.stringify({ status: item.status, reason: item.reason, errorCode: item.errorCode, operations, attempts: item.attempts.map(row => ({ checks: row.checks, generationAlignment: row.generationAlignment, backgroundResolution: row.backgroundResolution })) }))
      assert.equal(item.attempts.every(attempt => !attempt.detailAnalysis), true)
      assert.ok(prompts.every(prompt => prompt.includes('taskPolicy') && prompt.includes('generatedRepair')))
      if (mode === 'authorized-repair-clock') {
        const first = item.attempts[0]!, corrected = item.attempts.at(-1)!
        assert.equal(first.review && 'modelReadabilityCheck' in first.review ? first.review.modelReadabilityCheck?.result : undefined, 'satisfied')
        assert.equal(first.review!.checks.readability.result, 'violated')
        assert.deepEqual(corrected.layoutCorrection?.plan.placement, { scale: 1, left: 0, top: 0 })
        assert.equal(corrected.layoutCorrection?.plan.imageVersionId, first.outputId)
        assert.equal(corrected.review && 'clockContrast' in corrected.review ? corrected.review.clockContrast?.readableFraction : undefined, 1)
        const expected = JSON.parse(await readFile(new URL('./fixtures/wallpaper-clock-repair.expected.json', import.meta.url), 'utf8'))
        assert.deepEqual({ operations, generations: generations.size, reviews, edits: item.edits, sourceObservationRetained: contentDigest(first.plan) === contentDigest(corrected.plan), status: item.status }, expected)
      }
      if (mode === 'authorized-repair-placement') {
        const corrected = item.attempts.at(-1)!
        assert.equal(corrected.layoutCorrection?.plan.imageVersionId, item.attempts[0]!.outputId)
        assert.equal(corrected.plan.imageVersionId, item.originalId, 'Original source observation remains separate')
        assert.ok(corrected.layoutCorrection!.plan.placement.scale < 1)
        assert.match(prompts[1]!, /candidatePlacement/)
        assert.equal(corrected.layoutCorrection!.plan.truncations.length, 0, 'Already completed source damage is not reopened')
        assert.deepEqual(operations, ['wallpaper-plan', 'wallpaper-review', 'wallpaper-review'])
        const expected = JSON.parse(await readFile(new URL('./fixtures/wallpaper-candidate-placement.expected.json', import.meta.url), 'utf8'))
        assert.deepEqual({ operations, generations: generations.size, reviews, edits: item.edits, referencesPerGeneration: 1, originalObservationRetained: contentDigest(corrected.plan) === contentDigest(item.attempts[0]!.plan), referenceIsPreviousOutput: corrected.layoutCorrection?.plan.imageVersionId === item.attempts[0]!.outputId, completedDamageNotReopened: corrected.layoutCorrection?.plan.truncations.length === 0, status: item.status }, expected)
      }
      const expected = JSON.parse(await readFile(new URL('./fixtures/wallpaper-authorized-repair.expected.json', import.meta.url), 'utf8'))
      assert.deepEqual({ operations, generations: generations.size, reviews, edits: item.edits, referencesPerGeneration: 1 }, expected)
      if (mode === 'authorized-repair-budget') { assert.equal(item.status, 'needs-review'); assert.equal(item.reason, 'edit-limit'); assert.equal(f.repository.list('selection').length, 0) }
      else { assert.equal(item.status, 'passed', item.reason); assert.equal(f.repository.list('selection').length, 1); assert.equal(item.attempts.at(-1)!.review!.checks.subject.result, 'satisfied') }
      return
    }
    if (wholeCanvas) {
      const previous = contentDigest(run), saved = item.attempts.at(-1)!
      const originalReads = receiptReads
      await assert.rejects(f.action('wallpaper-continue', { runId: run.id, operationId: 'whole-canvas-only', recompose: { imageVersionId: item.imageVersionId, revision: saved.revision, mode: 'generated-canvas-v1', reviewPolicy: 'current', backgroundResolution: 'current' } }), { code: 'constraint-conflict', stage: 'wallpaper-recompose' })
      assert.equal(receiptReads, originalReads)
      assert.equal(contentDigest(f.domain.require('run', run.id)), previous)
      assert.equal(generations.size, 1); assert.equal(item.edits, 1)
      assert.equal(saved.compositionMode, 'generated-canvas-v1')
      assert.ok(saved.generatedImageId)
      assert.ok(f.domain.require('imageVersion', saved.generatedImageId), 'The historical provider result remains readable')
      assert.equal(saved.outputId, undefined, JSON.stringify({ status: item.status, reason: item.reason, errorCode: item.errorCode }))
      assert.equal(f.repository.list('selection').length, 0)
      return
    }
    assert.equal(item.status, 'passed', JSON.stringify({ status: item.status, reason: item.reason, errorCode: item.errorCode, edits: item.edits, operations, requests: f.repository.list('request').map(record => ({ state: record.state, detail: z.object({ error: z.unknown(), diagnostics: z.unknown().optional() }).safeParse(record.data).data })) }))
    const expected = JSON.parse(await readFile(new URL('./fixtures/wallpaper-edit-pipeline.expected.json', import.meta.url), 'utf8'))
    assert.deepEqual({ operations, generations: generations.size, reviews, edits: item.edits, referencesPerGeneration: 1 }, expected)
    assert.equal(item.attempts.filter(attempt => attempt.generationAlignment?.result === 'reframed-source').length, 1)
    assert.equal(item.attempts.filter(attempt => attempt.generation).length, 3)
    assert.ok(item.attempts.filter(attempt => attempt.generation).every(attempt => attempt.generatedImageId))
    assert.ok(item.attempts.at(-1)?.retryTarget === 'rendering')
    assert.match(prompts[1]!, /reframed-source/); assert.match(prompts[2]!, /visible seam/)
    assert.equal(item.attempts.at(-1)?.detailAnalysis?.protectedSubjectExtent, 'cut-off')
    assert.equal(item.attempts.at(-1)?.detailAnalysis?.outcome, 'ready-for-edit')
    assert.equal(item.decisions?.length ?? 0, 0, 'Native readiness proceeds directly to editing without another routing round')
    if (mode === 'real-response') {
      assert.equal(item.attempts.at(-1)?.detailAnalysis?.retainedUncertainties?.length, 3)
      assert.equal(item.attempts.at(-1)?.detailAnalysis?.findings?.filter(finding => finding.result === 'unresolved').length, 4)
      assert.match(prompts[0]!, /retainedUnknowns/)
    }
    assert.equal(f.repository.list('selection').length, 1)
    const output = f.domain.require('imageVersion', item.attempts.at(-1)!.outputId!)
    assert.deepEqual({ width: output.geometry.width, height: output.geometry.height }, { width: 1845, height: 3280 })
    const last = item.attempts.at(-1)!, settings = wallpaperSettingsSchema.parse(specOf(run).fixed.wallpaper)
    const complete = f.domain.require('imageVersion', last.generatedImageId!)
    const providerPixels = await sharp(await f.files.read(complete.blob)).resize(settings.width, settings.height).removeAlpha().raw().toBuffer()
    assert.deepEqual(await sharp(await f.files.read(output.blob)).removeAlpha().raw().toBuffer(), providerPixels, 'Final pixels come from the complete provider canvas without source restoration')
  } finally { await f.cleanup(); await context.fiber.dispose() }
})

test('a source-repair claim cannot waive original completeness without Host authorization or pass an incomplete final subject', () => {
  const checks = Object.fromEntries([...wallpaperReviewKeys, 'clarity'].map(key => [key, { result: 'satisfied', reason: 'Independent test observation.' }]))
  const value = { reviewVersion: 'wallpaper-review-source-v2', sourceRepair: { result: 'satisfied', reason: 'An edge continuation was inspected.' }, subject: 'Vine', styleResults: [], checks, issues: [], subjectIntegrity: { mode: 'single', source: { extent: 'cut-off', reason: 'Source frame edge.', imageVersionId: 'source' }, output: { extent: 'complete', reason: 'Actual complete result.', imageVersionId: 'final' }, task: { result: 'satisfied', reason: 'Task observation.' } } }
  const schema = wallpaperReviewOutputSchema('wallpaper-review-source-v2', [], ['source', 'final'], 'final', 'source')
  assert.equal(wallpaperVerdict(applyWallpaperSourceReview(schema.parse(value))), 'reject')
  assert.equal(wallpaperVerdict(applyWallpaperSourceReview(schema.parse(value), true)), 'pass')
  for (const extent of ['cut-off', 'unknown', 'occluded']) assert.notEqual(wallpaperVerdict(applyWallpaperSourceReview(schema.parse({ ...value, subjectIntegrity: { ...value.subjectIntegrity, output: { ...value.subjectIntegrity.output, extent } } }), true)), 'pass')
  assert.equal(schema.safeParse({ ...value, sourceRepairAuthorized: true }).success, false)
  assert.equal(wallpaperVerdict(applyWallpaperSourceReview(schema.parse({ ...value, sourceRepair: { result: 'unknown', reason: 'No sufficient pixels.' } }), true)), 'needs-review')
})

test('framing detection never approves uniform imagery and leaves the final visual judgment to independent review', async () => {
  const settings = wallpaperSettingsSchema.parse({ backgroundAlignment: {} })
  const original = await sharp({ create: { width: 941, height: 1672, channels: 3, background: '#777777' } }).png().toBuffer()
  const plan = { version: 1 as const, imageVersionId: 'original', mode: 'single' as const, subject: 'Fixture', evidence: 'Fixture', priorities: [], anchors: [], truncations: [], uncertainties: [], regions: [], placement: { scale: 1, left: 452, top: 871 }, reason: 'Fixture' }
  assert.equal((await wallpaperGenerationAlignment(original, original, plan, settings))?.result, 'not-detected')
  assert.equal(await wallpaperGenerationAlignment(original, original, plan, wallpaperSettingsSchema.parse({})), undefined)
})

test('protected placement rejects a repainted full-source view before source pixels can be pasted over it', async () => {
  const settings = wallpaperSettingsSchema.parse({ backgroundAlignment: {} })
  const width = 941, height = 1672, rgb = Buffer.alloc(width * height * 3)
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const at = (y * width + x) * 3
    rgb[at] = Math.floor(x / 100) % 2 ? 190 : 40
    rgb[at + 1] = Math.floor(y / 170) % 2 ? 180 : 60
    rgb[at + 2] = Math.floor((x + y) / 90) % 2 ? 120 : 220
  }
  const original = await sharp(rgb, { raw: { width, height, channels: 3 } }).png().toBuffer()
  const plan = { version: 1 as const, imageVersionId: 'source', mode: 'single' as const, subject: 'Fixture', evidence: 'Fixture', priorities: [], anchors: [], truncations: [], uncertainties: [], regions: [{ name: 'Subject', role: 'subject' as const, rect: { x: .2, y: .2, width: .6, height: .6 } }], placement: { scale: 1, left: 452, top: 871 }, reason: 'Fixture' }
  const repaint = await sharp(original).composite([{ input: await sharp({ create: { width: 500, height: 500, channels: 3, background: '#c7bca4' } }).png().toBuffer(), left: 100, top: 200 }]).png().toBuffer()
  const rejected = await wallpaperGenerationAlignment(original, repaint, plan, settings, true)
  assert.equal(rejected?.result, 'misaligned-source')
  const correct = await sharp({ create: { width: 1845, height: 3280, channels: 3, background: '#c7bca4' } }).composite([{ input: original, left: 452, top: 871 }]).png().toBuffer()
  assert.equal((await wallpaperGenerationAlignment(original, correct, plan, settings, true))?.result, 'not-detected')
})

test('a direct review with a reported defect cannot qualify a contradictory all-satisfied check list', () => {
  const value = { reviewVersion: 'wallpaper-review-source-v2', sourceRepair: { result: 'satisfied', reason: 'No repair needed.' }, subject: 'Subject', styleResults: [], checks: Object.fromEntries([...wallpaperReviewKeys, 'clarity'].map(key => [key, { result: 'satisfied', reason: 'Scripted check.' }])), issues: [{ kind: 'background', reason: 'A visible rectangular seam remains.' }], subjectIntegrity: { mode: 'single', source: { extent: 'complete', reason: 'Source.', imageVersionId: 'source' }, output: { extent: 'complete', reason: 'Output.', imageVersionId: 'final' }, task: { result: 'satisfied', reason: 'Task.' } } }
  assert.equal(wallpaperVerdict(applyWallpaperSourceReview(value)), 'needs-review')
})
