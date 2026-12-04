/** Normal direct-crop admissions use the same spatial evidence as expansion previews. Scripted reviews test orchestration, not image quality. */
import assert from 'node:assert/strict'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'
import sharp from 'sharp'
import { z } from 'zod'
import { Context } from '@deepseek-ai/cordis'
import { brandString } from '@deepseek-ai/dsh-brand'
import LlmRuntime, { type ImageGenerationRequest, type ImageGenerationTask, type ImageGenerationTaskId } from '@deepseek-ai/dsh-llm'
import LocalAttachmentStore from '../../../../packages/attachment/attachment-local/src/index.ts'
import { dataOf, specOf } from '../src/host/runtime.ts'
import { resolveWallpaperProcessing, wallpaperRepairPolicySchema } from '../src/shared/wallpaper-policy.ts'
import { wallpaperStateSchema, type WallpaperPlan } from '../src/shared/wallpaper.ts'
import { serviceFixture, registerFixtureImageCatalog } from './helpers/service-fixture.ts'
import { wallpaperFixtureResponse } from './helpers/wallpaper-response.ts'

const expected = JSON.parse(await readFile(new URL('./expected/wallpaper-positioned-admission.json', import.meta.url), 'utf8'))
for (const mode of ['subject', 'unknown', 'duplicate', 'repair', 'abstract', 'drift', 'top-repair', 'supporting-hold', 'supporting-rough-bounds'] as const) test(`normal positioned admission ${mode} retains receipts and requires independent review`, async t => {
  const f = await serviceFixture(), context = new Context(), llm = new LlmRuntime(context)
  const attachments = new LocalAttachmentStore(context, { dshHome: f.root })
  registerFixtureImageCatalog(context, llm, 'isolated-positioned-images', ['fixture'])
  t.after(async () => { await f.cleanup(); await context.fiber.dispose() })
  f.host.llm = llm; f.host.attachments = attachments
  f.service.config.wallpaper.processing = resolveWallpaperProcessing()
  f.service.config.wallpaper.repairPolicy = wallpaperRepairPolicySchema.parse({})
  f.service.config.wallpaper.imageProvider = 'isolated-positioned-images'; f.service.config.wallpaper.imageModel = 'fixture'
  const correcting = mode === 'repair' || mode === 'top-repair'
  f.service.config.wallpaper.maxEditsPerImage = correcting ? 2 : 1
  f.service.config.wallpaper.decision = { version: 'wallpaper-decision-v1', enabled: false, maxRoundsPerImage: 2, maxDetailRequests: 1 }
  f.service.config.wallpaper.backgroundResolution = { ...f.service.config.wallpaper.backgroundResolution!, enabled: false }
  f.service.config.wallpaper.clarity = { ...f.service.config.wallpaper.clarity!, enabled: false }
  const source = await sharp({ create: { width: mode === 'abstract' ? 1672 : 1600, height: mode === 'abstract' ? 941 : 1000, channels: 3, background: '#728b81' } }).png().toBuffer()
  const path = join(f.root, 'original.png'); await writeFile(path, source)
  const requests: ImageGenerationRequest[] = [], tasks = new Map<string, ImageGenerationTask>()
  llm.getImageGeneration = async handle => {
    const saved = tasks.get(handle.id)
    if (!saved) throw Object.assign(new Error('No saved isolated receipt'), { code: 'IMAGE_GENERATION_NOT_FOUND' })
    return saved
  }
  llm.startImageGeneration = async request => {
    requests.push(request)
    const bytes = await sharp({ create: { width: 1845, height: 3280, channels: 3, background: mode === 'drift' ? '#bd426a' : correcting && requests.length > 1 ? '#738c82' : '#728b81' } }).png().toBuffer()
    const original = await attachments.saveFile({ data: bytes, name: 'fixture-complete-canvas.png' })
    const [preview] = await attachments.saveImages([{ data: bytes, mediaType: 'image/png' }]); assert.ok(preview)
    const task: ImageGenerationTask = { id: request.id, provider: request.provider, model: request.model, taskId: brandString<ImageGenerationTaskId>('fixture-positioned-' + mode), state: 'succeeded', images: [{ original, preview }] }
    tasks.set(request.id, task)
    return task
  }
  const rect = { x: 0.25, y: 0.3, width: 0.5, height: 0.4 }
  let reviews = 0
  const send = f.http.request.bind(f.http)
  f.http.request = async (url, request) => {
    if (!url.startsWith('https://vision.example.test')) return send(url, request)
    const messages = z.object({ messages: z.array(z.object({ role: z.string(), content: z.union([z.string(), z.array(z.object({ text: z.string().optional() }).passthrough())]) })) }).parse(JSON.parse(Buffer.from(request.body!).toString('utf8'))).messages
    const content = messages.find(row => row.role === 'user')?.content; assert.ok(Array.isArray(content))
    const descriptor = JSON.parse(content[0]!.text!)
    const input = z.object({ input: z.object({ operation: z.string(), requestId: z.string(), images: z.array(z.object({ imageVersionId: z.string(), role: z.string() })) }) }).parse(descriptor).input
    const original = input.images.find(image => image.role === 'wallpaper-original'); assert.ok(original)
    let output: object
    if (input.operation === 'wallpaper-plan') output = {
      version: 1, imageVersionId: original.imageVersionId, mode: mode === 'abstract' ? 'abstract' : 'single', subject: 'Fixture subject', sourceMedium: 'photograph', evidence: 'Independently scripted source identity.', priorities: [], anchors: ['Continue the green background.'], truncations: [], uncertainties: [],
      objectRoles: mode === 'abstract' ? [] : [{ entityId: 'subject', name: 'Fixture subject', role: 'primary', evidence: 'One source subject.', rect, sourceEdges: [], safetyClass: 'general', sourceIntent: { framing: 'whole', visibility: 'visible', preserve: ['The original outline.'], relationships: [] } }, ...((mode === 'supporting-hold' || mode === 'supporting-rough-bounds') ? [{ entityId: 'supporting-bottle', name: 'Supporting bottle', role: 'supporting', evidence: 'A cap is cut by the original top frame.', rect: { x: 0.2, y: mode === 'supporting-hold' ? 0 : 0.02, width: 0.2, height: 0.2 }, sourceEdges: ['top'], sourceIntent: { framing: 'uncertain', visibility: mode === 'supporting-hold' ? 'uncertain' : 'frame-cropped', preserve: ['The visible cap and body'], relationships: [] } }] : [])],
      regions: mode === 'abstract' ? [] : [{ entityId: 'subject', name: 'Fixture subject', role: 'subject', rect }], reason: 'Preserve the confirmed source.', editPrompt: 'Continue the green scene without changing its focal object.',
    }
    else {
      assert.equal(input.operation, 'wallpaper-review'); reviews++
      const actual = input.images.find(image => image.role === 'actual-wallpaper'); assert.ok(actual)
      const run = f.repository.list('run').find(row => input.requestId.startsWith(row.id + ':')); assert.ok(run)
      const attempt = wallpaperStateSchema.parse(dataOf(run).checkpoint.wallpaper).items[0]?.attempts.at(-1); assert.ok(attempt)
      const sourceImage = f.domain.require('imageVersion', original.imageVersionId), placement = attempt.plan.placement
      const positioned = { x: (placement.left + rect.x * sourceImage.geometry.width * placement.scale) / 1845, y: (placement.top + rect.y * sourceImage.geometry.height * placement.scale) / 3280, width: rect.width * sourceImage.geometry.width * placement.scale / 1845, height: rect.height * sourceImage.geometry.height * placement.scale / 3280 }
      output = { protocol: mode === 'unknown' ? 'practical-v2' : 'practical-v1', reviewVersion: 'wallpaper-review-source-v4', sourceImageVersionId: original.imageVersionId, outputImageVersionId: actual.imageVersionId, subject: 'Fixture subject', mode: mode === 'abstract' ? 'abstract' : 'single',
        actualLayout: { regions: mode === 'abstract' ? [] : [{ entityId: 'subject', name: 'Fixture subject', role: 'subject', scope: 'core', rect: mode === 'drift' || mode === 'top-repair' && requests.length === 1 ? { ...positioned, y: 0.29 } : positioned }] },
        defects: mode === 'duplicate' || mode === 'repair' && requests.length === 1 ? [{ kind: 'duplicate-subject', severity: 'major', reason: 'A scripted second subject is unacceptable.', outputRect: { x: 0.7, y: 0.6, width: 0.2, height: 0.2 } }] : [], uncertainties: mode === 'unknown' ? ['Identity detail remains unconfirmed.'] : [],
        ...(mode === 'unknown' ? { sourcePreservation: [{ entityId: 'subject', framing: { result: 'satisfied', reason: 'The original framing remains visible.' }, appearance: { result: 'unknown', reason: 'Identity detail remains unconfirmed.' }, relationships: { result: 'satisfied', reason: 'The source relationships remain unchanged.' } }], sourceStyle: { result: 'satisfied', reason: 'The source medium remains unchanged.' } } : {}),
        sourceMeasurements: { sourceImageVersionId: original.imageVersionId, measurements: mode === 'abstract' ? [] : [{ entityId: 'subject', result: 'measured', rect, reason: 'Independent original fixture outline; excludes all background and supporting props.' }] } }
    }
    const response = wallpaperFixtureResponse(descriptor, output, f.repository.list('imageVersion'))
    return { status: 200, headers: { 'content-type': 'application/json' }, bytes: Buffer.from(JSON.stringify({ choices: [{ message: { content: JSON.stringify(response) }, finish_reason: 'stop' }] })) }
  }
  await f.service.initialize()
  const { runId } = z.object({ runId: z.string() }).parse(await f.action('direct-crop-start', { operationId: 'positioned-' + mode, name: 'Normal direct-crop fixture', source: { kind: 'local', files: [{ path, name: 'original.png' }] } }))
  await f.jobs.drain()
  const run = f.domain.require('run', runId), item = wallpaperStateSchema.parse(dataOf(run).checkpoint.wallpaper).items[0], attempt = item?.attempts.at(-1)
  if (mode === 'supporting-hold') {
    assert.equal(item?.status, 'needs-review', JSON.stringify({ placement: attempt?.plan.placement, objects: attempt?.plan.objectRoles, needsOutpaint: attempt?.needsOutpaint }))
    assert.equal(item.failedStep, 'rendering')
    assert.equal(item.reason, 'source-supporting-structure-unconfirmed:Supporting bottle')
    assert.equal(requests.length, 0, 'Unconfirmed interior cuts stop before any image request.')
    assert.equal(reviews, 0)
    assert.equal(item.edits, 0)
    assert.ok(attempt)
    assert.ok(attempt.plan.objectRoles?.some(object => object.entityId === 'supporting-bottle' && object.role === 'supporting'))
    assert.equal(attempt.generationOperation, undefined)
    assert.equal(f.repository.list('selection').length, 0)
    return
  }
  assert.ok(attempt?.generationInput, JSON.stringify({ status: item?.status, reason: item?.reason, checks: attempt?.checks, needsOutpaint: attempt?.needsOutpaint }))
  assert.equal(specOf(run).fixed.expansionTest, undefined)
  assert.equal(specOf(run).fixed.sourceAlignmentReview, 'native-pixels-v1')
  assert.equal(requests.length, correcting ? 2 : 1)
  const request = requests[0]; assert.ok(request)
  if (mode === 'supporting-rough-bounds') {
    assert.match(request.prompt, /内部原图断口补全清单.*supporting-bottle/)
    assert.match(request.prompt, /粗略物件框不是逐像素轮廓/)
    assert.match(request.prompt, /已经自然结束的轮廓保持原样/)
    assert.match(request.prompt, /不移动或重画主角/)
  }
  assert.deepEqual({ version: attempt.generationInput.version, roles: attempt.generationInput.references.map(reference => reference.role), masked: !!request.mask, background: request.background ?? null }, mode === 'abstract' ? expected.abstract : expected.subject)
  if (mode !== 'abstract') {
    const latestRequest = requests.at(-1); assert.ok(latestRequest?.mask)
    assert.ok(attempt.generationInput.version === 'wallpaper-edit-input-v10')
    assert.ok(request.mask)
    assert.equal(attempt.generationInput.mask?.attachmentId, latestRequest.mask.attachmentId)
    assert.equal(attempt.generationInput.mask?.width, latestRequest.references[0]?.width)
    assert.equal(attempt.generationInput.mask?.height, latestRequest.references[0]?.height)
    assert.match(request.prompt, /只核对原貌，不提供新构图/)
  }
  if (correcting) {
    assert.match(requests[1]?.prompt ?? '', mode === 'repair' ? /A scripted second subject is unacceptable/ : /顶部 1032px（画高的 31.46%）只能保留背景/)
    assert.match(requests[1]?.prompt ?? '', /图1仍是唯一位置依据/)
    if (mode === 'repair') assert.deepEqual(requests[1]?.references, requests[0]?.references, 'Content repair retains the same positioned reference')
    if (mode === 'top-repair') for (const [requestIndex, sent] of requests.entries()) {
      const saved = item?.attempts[requestIndex]?.generationInput; assert.ok(saved)
      assert.ok(saved.version === 'wallpaper-edit-input-v10')
      const canvas = sent.references[0]; assert.ok(canvas)
      assert.deepEqual({ width: canvas.width, height: canvas.height }, { width: saved.references[0].width, height: saved.references[0].height })
      assert.ok(Math.abs(canvas.width - canvas.height * 1845 / 3280) <= 1, 'Attachment admission preserves the full wallpaper aspect ratio')
      assert.equal(saved.mask.width, canvas.width); assert.equal(saved.mask.height, canvas.height)
      for (const [index, reference] of sent.references.entries()) {
        if (index === 0) continue
        const sourceCrop: WallpaperPlan['regions'][number]['rect'] | undefined = saved.references[index]?.sourceRect; assert.ok(sourceCrop)
        assert.equal(saved.references[index]?.role, 'subject-detail')
        const stored = await attachments.readImage(reference)
        const sourcePixels: Buffer = await sharp(source).extract({ left: Math.round(sourceCrop.x * 1600), top: Math.round(sourceCrop.y * 1000), width: Math.round(sourceCrop.width * 1600), height: Math.round(sourceCrop.height * 1000) }).removeAlpha().raw().toBuffer()
        assert.deepEqual(await sharp(stored.data).removeAlpha().raw().toBuffer(), sourcePixels, 'Repositioning keeps appearance evidence from the same original source pixels')
      }
    }
  }
  assert.ok(reviews > 0, 'A normal admission continues past preview to independent quality review')
  const blocked = mode === 'unknown' || mode === 'duplicate' || mode === 'drift'
  assert.equal(item?.status, blocked ? 'needs-review' : 'passed', JSON.stringify({ status: item?.status, reason: item?.reason, checks: attempt.checks, issues: attempt.review?.issues }))
  assert.equal(f.repository.list('selection').length, blocked ? 0 : 1)
  if (mode === 'drift') {
    assert.equal(attempt.generationAlignment?.result, 'misaligned-source')
    assert.ok(attempt.review)
    assert.notEqual(attempt.review.checks.protection.result, 'satisfied', 'Actual overflowing endpoints remain blocked after the correlation screen')
  }
})
