/** Isolated real-pixel execution; scripted review conclusions do not establish real model quality. */
import test from 'node:test'
import assert from 'node:assert/strict'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import sharp from 'sharp'
import { z } from 'zod'
import { useHistoricalWallpaperCpu, serviceFixture } from './helpers/service-fixture.ts'
import { dataOf, specOf } from '../src/host/runtime.ts'
import { wallpaperStateSchema, wallpaperReviewKeys, wallpaperViewSchema } from '../src/shared/wallpaper.ts'
import { wallpaperDecisionSettingsSchema } from '../src/shared/wallpaper-decision.ts'
import { wallpaperFixtureResponse } from './helpers/wallpaper-response.ts'

async function execute(clarity: 'satisfied' | 'violated' | 'unknown', cutOff = false) {
  const f = await serviceFixture(undefined, { maxReferenceImages: 6, maxReferenceBytes: 8_000_000, maxImportBytes: 24_000_000 })
  useHistoricalWallpaperCpu(f)
  f.service.config.wallpaper.decision = wallpaperDecisionSettingsSchema.parse({ enabled: false })
  await f.service.initialize()
  const width = 2000, height = 3500, raw = Buffer.alloc(width * height * 3)
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) { const at = (y * width + x) * 3; raw[at] = Math.floor(x / 12) % 2 ? 70 : 130; raw[at + 1] = (x + y) % 180 + 40; raw[at + 2] = Math.floor(y / 8) % 2 ? 80 : 120 }
  f.http.image = await sharp(raw, { raw: { width, height, channels: 3 } }).png().toBuffer()
  const send = f.http.request.bind(f.http), reviewInputs: { images: { imageVersionId: string; role: string }[]; usage: { imageRepresentations: { imageVersionId: string; sourceImageVersionId?: string | undefined; sourceRect?: { x: number; y: number; width: number; height: number } | undefined }[] } }[] = []
  f.http.request = async (url, request) => {
    if (!url.startsWith('https://vision.example.test')) return send(url, request)
    const body = JSON.parse(Buffer.from(request.body!).toString('utf8'))
    const user = body.messages.find((row: { role: string }) => row.role === 'user').content
    const descriptor = JSON.parse(user[0].text)
    const input = z.object({ input: z.object({ operation: z.string(), images: z.array(z.object({ imageVersionId: z.string(), role: z.string() })), rules: z.array(z.object({ ruleId: z.string() })), usage: z.unknown().optional() }) }).parse(descriptor).input
    if (!input.operation.startsWith('wallpaper-')) return send(url, request)
    let result: object
    if (input.operation === 'wallpaper-plan') result = { version: 1, imageVersionId: input.images[0]!.imageVersionId, mode: 'single', subject: 'Visible vehicle', evidence: 'Scripted source annotations.', priorities: [], anchors: [], truncations: [], uncertainties: [], regions: [
      { name: 'Whole vehicle', role: 'subject', rect: { x: 0.3, y: 0.4, width: 0.3, height: 0.1 } }, { name: 'Identity marking', role: 'critical', rect: { x: 0.43, y: 0.46, width: 0.02, height: 0.02 } },
    ], reason: 'Source covers the canvas without generation.', editPrompt: 'Retain the original subject pixels and continuous surrounding source texture.' }
    else {
      const usage = z.object({ imageRepresentations: z.array(z.object({ imageVersionId: z.string(), sourceImageVersionId: z.string().optional(), sourceRect: z.object({ x: z.number(), y: z.number(), width: z.number(), height: z.number() }).optional() })) }).parse(input.usage)
      reviewInputs.push({ images: input.images, usage })
      const original = input.images.find(row => row.role === 'wallpaper-original')!, final = input.images.find(row => row.role === 'actual-wallpaper')!, detail = input.images.find(row => row.role === 'actual-wallpaper-detail-only')!
      result = { reviewVersion: 'wallpaper-review-source-v1', subject: 'Scripted complete subject.', checks: { ...Object.fromEntries(wallpaperReviewKeys.map(key => [key, { result: 'satisfied', reason: 'Scripted independent check.' }])), clarity: { result: reviewInputs.length === 1 ? clarity : 'satisfied', reason: 'Scripted clarity check.' } }, issues: [], styleResults: input.rules.map(rule => ({ ruleId: rule.ruleId, result: 'satisfied', reason: 'Actual scripted final pixels.', evidenceImageVersionIds: [final.imageVersionId, detail.imageVersionId] })), subjectIntegrity: { mode: 'single', source: { extent: cutOff ? 'cut-off' : 'complete', reason: 'Scripted source extent.', imageVersionId: original.imageVersionId }, output: { extent: cutOff ? 'cut-off' : 'complete', reason: 'Scripted output extent.', imageVersionId: final.imageVersionId }, task: { result: 'satisfied', reason: 'Frozen task requirement.' } } }
    }
    return { status: 200, headers: { 'content-type': 'application/json' }, bytes: Buffer.from(JSON.stringify({ choices: [{ message: { content: JSON.stringify(wallpaperFixtureResponse(descriptor, result, f.repository.list('imageVersion'))) }, finish_reason: 'stop' }] })) }
  }
  try {
    const sourcePath = join(f.root, 'vehicle.png')
    await writeFile(sourcePath, f.http.image)
    const started = z.object({ runId: z.string() }).parse(await f.action('direct-crop-start', {
      operationId: 'wallpaper', name: 'Clarity execution',
      source: { kind: 'local', files: [{ path: sourcePath, name: 'vehicle.png' }] },
    }))
    await f.jobs.drain()
    const run = f.domain.require('run', started.runId), state = wallpaperStateSchema.parse(dataOf(run).checkpoint.wallpaper), item = state.items[0]!
    const attempt = item.attempts.at(-1)
    assert.ok(attempt, JSON.stringify({ item, error: dataOf(run).error, requests: f.repository.list('request').filter(row => row.runId === run.id).map(row => ({ state: row.state, validation: z.object({ metadata: z.object({ validation: z.unknown().optional() }).optional() }).parse(row.data).metadata?.validation })) }))
    return { f, run, item, attempt, reviewInputs }
  } catch (error) { await f.cleanup(); throw error }
}

test('new wallpaper checks sufficient detail once and saves mapped ROI views without unnecessary enhancement', async () => {
  const result = await execute('satisfied')
  try {
    assert.equal(result.item.status, 'passed', JSON.stringify(result.item))
    assert.equal(result.attempt.clarity?.status, 'not-needed'); assert.equal(result.attempt.clarity?.enhancedOutputId, undefined)
    assert.equal(specOf(result.run).fixed.resolutionPolicy, 'resize-only-v1')
    assert.equal(result.reviewInputs.length, 1); assert.equal(result.item.edits, 0)
    const views = result.reviewInputs[0]!.usage.imageRepresentations.filter(row => row.sourceRect)
    assert.equal(views.length, 2)
    for (const view of views) { const image = result.f.domain.require('imageVersion', view.imageVersionId); assert.equal(image.parentImageVersionId, view.sourceImageVersionId); assert.deepEqual(image.processing?.requestedRect, view.sourceRect) }
    const read = wallpaperViewSchema.parse(await result.f.action('wallpaper-read', { sourceRunId: z.string().parse(specOf(result.run).input.sourceRunId), runId: result.run.id }))
    assert.ok(!views.some(view => read.sourceImages[result.item.originalId!]!.previewPath.includes(view.imageVersionId)))
  } finally { await result.f.cleanup() }
})

test('a blurry result retains its failed quality review without enhancement or an extra image request', async () => {
  const result = await execute('violated')
  try {
    assert.equal(result.item.status, 'needs-review', JSON.stringify(result.item))
    assert.equal(result.item.edits, 0); assert.equal(result.reviewInputs.length, 1)
    assert.equal(result.attempt.clarity?.status, 'needs-review')
    assert.equal(result.attempt.clarityBaseReview, undefined)
    assert.equal(result.attempt.clarity?.enhancedOutputId, undefined)
    assert.ok(result.attempt.review && 'clarity' in result.attempt.review.checks)
    assert.equal(result.attempt.review.checks.clarity.result, 'violated')
  } finally { await result.f.cleanup() }
})

test('unknown detail and a cut-off source never trigger enhancement to obtain an automatic pass', async () => {
  for (const [clarity, cutOff, expected] of [['unknown', false, 'needs-review'], ['violated', true, 'rejected']] as const) {
    const result = await execute(clarity, cutOff)
    try { assert.equal(result.item.status, expected, JSON.stringify(result.item)); assert.equal(result.attempt.clarity?.enhancedOutputId, undefined); assert.equal(result.reviewInputs.length, 1); assert.equal(result.item.edits, 0) }
    finally { await result.f.cleanup() }
  }
})
