/** Isolated real-pixel execution; scripted review conclusions do not establish real model quality. */
import test from 'node:test'
import assert from 'node:assert/strict'
import sharp from 'sharp'
import { z } from 'zod'
import { useHistoricalWallpaperCpu, serviceFixture } from './helpers/service-fixture.ts'
import { readSearchPotential } from '../src/host/search-potential.ts'
import { dataOf, specOf } from '../src/host/runtime.ts'
import { wallpaperStateSchema, wallpaperReviewKeys, wallpaperViewSchema, wallpaperVerdict } from '../src/shared/wallpaper.ts'
import { wallpaperDecisionSettingsSchema } from '../src/shared/wallpaper-decision.ts'
import { wallpaperFixtureResponse } from './helpers/wallpaper-response.ts'
import { wallpaperPromptBundleSchema, wallpaperSettingsSchema } from '../src/shared/wallpaper.ts'
import { resolveWallpaperProcessing } from '../src/shared/wallpaper-policy.ts'

async function execute(clarity: 'satisfied' | 'violated' | 'unknown', cutOff = false, preview = false, potentialSource = false) {
  const f = await serviceFixture(undefined, { maxReferenceImages: 6, maxReferenceBytes: 8_000_000, maxImportBytes: 24_000_000 })
  useHistoricalWallpaperCpu(f)
  if (preview) f.service.config.wallpaper.processing = resolveWallpaperProcessing()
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
    if (!input.operation.startsWith('wallpaper-')) {
      const response = await send(url, request)
      if (!potentialSource) return response
      const envelope = z.object({ choices: z.array(z.object({ message: z.object({ content: z.string() }), finish_reason: z.string() })) }).parse(JSON.parse(response.bytes.toString('utf8')))
      const output = z.record(z.string(), z.json()).parse(JSON.parse(envelope.choices[0]!.message.content))
      if (input.operation === 'summarize') {
        const summary = z.object({ suggestedRules: z.array(z.object({ statement: z.string(), dimension: z.string(), stage: z.string() }).catchall(z.json())), dimensions: z.array(z.object({ dimension: z.string() }).catchall(z.json())) }).parse(output)
        summary.suggestedRules[0] = { ...summary.suggestedRules[0]!, dimension: 'composition', stage: 'final', statement: 'Portrait composition with the full visible subject retained.' }
        summary.dimensions[0] = { ...summary.dimensions[0]!, dimension: 'composition' }
        Object.assign(output, summary)
      }
      if (input.operation === 'review' && input.rules.length && descriptor.outputSchema.properties.cropPlan) {
        const review = z.object({ ruleResults: z.array(z.object({ ruleId: z.string() }).catchall(z.json())) }).parse(output)
        output.ruleResults = review.ruleResults.map(rule => ({ ...rule, status: 'violated', reason: 'The uncropped composition needs adaptation.' }))
        output.cropPlan = { cropRect: { x: 0.1, y: 0, width: 0.8, height: 1 }, protectedRegion: { x: 0.3, y: 0.4, width: 0.3, height: 0.1 }, repairableRuleIds: review.ruleResults.map(rule => rule.ruleId), reason: 'A crop can keep the complete centered vehicle.' }
      }
      envelope.choices[0]!.message.content = JSON.stringify(output)
      return { ...response, bytes: Buffer.from(JSON.stringify(envelope)) }
    }
    let result: object
    if (input.operation === 'wallpaper-plan') result = { version: 1, imageVersionId: input.images[0]!.imageVersionId, mode: 'single', subject: 'Visible vehicle', evidence: 'Scripted source annotations.', priorities: [], anchors: [], truncations: [], uncertainties: [], regions: preview ? [] : [
      { name: 'Whole vehicle', role: 'subject', rect: { x: 0.3, y: 0.4, width: 0.3, height: 0.1 } }, { name: 'Identity marking', role: 'critical', rect: { x: 0.43, y: 0.46, width: 0.02, height: 0.02 } },
    ], ...(preview ? { objectRoles: [
      { entityId: 'vehicle', name: 'Whole vehicle', role: 'primary', safetyClass: 'automobile', rect: { x: 0.3, y: 0.4, width: 0.3, height: 0.1 }, sourceEdges: [], evidence: 'Independently scripted complete vehicle bounds.' },
      { entityId: 'identity', name: 'Identity marking', role: 'critical-part', safetyClass: 'automobile', rect: { x: 0.43, y: 0.46, width: 0.02, height: 0.02 }, sourceEdges: [], evidence: 'Independently scripted small source marking.' },
    ] } : {}), reason: 'Source covers the canvas without generation.', editPrompt: 'Retain the original subject pixels and continuous surrounding source texture.' }
    else {
      const usage = z.object({ imageRepresentations: z.array(z.object({ imageVersionId: z.string(), sourceImageVersionId: z.string().optional(), sourceRect: z.object({ x: z.number(), y: z.number(), width: z.number(), height: z.number() }).optional() })) }).parse(input.usage)
      reviewInputs.push({ images: input.images, usage })
      const original = input.images.find(row => row.role === 'wallpaper-original')!, final = input.images.find(row => row.role === 'actual-wallpaper')!, detail = input.images.find(row => row.role === 'actual-wallpaper-detail-only')!
      result = { reviewVersion: 'wallpaper-review-v4', subject: 'Scripted complete subject.', checks: { ...Object.fromEntries(wallpaperReviewKeys.map(key => [key, { result: 'satisfied', reason: 'Scripted independent check.' }])), clarity: { result: reviewInputs.length === 1 ? clarity : 'satisfied', reason: 'Scripted clarity check.' } }, issues: [], styleResults: input.rules.map(rule => ({ ruleId: rule.ruleId, result: 'satisfied', reason: 'Actual scripted final pixels.', evidenceImageVersionIds: [final.imageVersionId, detail.imageVersionId] })), subjectIntegrity: { mode: 'single', source: { extent: cutOff ? 'cut-off' : 'complete', reason: 'Scripted source extent.', imageVersionId: original.imageVersionId }, output: { extent: cutOff ? 'cut-off' : 'complete', reason: 'Scripted output extent.', imageVersionId: final.imageVersionId }, task: { result: 'satisfied', reason: 'Frozen task requirement.' } } }
    }
    return { status: 200, headers: { 'content-type': 'application/json' }, bytes: Buffer.from(JSON.stringify({ choices: [{ message: { content: JSON.stringify(preview ? wallpaperFixtureResponse(descriptor, result, f.repository.list('imageVersion')) : result) }, finish_reason: 'stop' }] })) }
  }
  try {
    const style = z.object({ id: z.string() }).parse(await f.action('style-create', { operationId: 'style', name: 'Clarity execution' }))
    await f.action('reference-import', { operationId: 'reference', styleId: style.id, expectedRevision: 1, files: [{ name: 'reference.png', mime: 'image/png', base64: f.referenceImage.toString('base64'), role: 'positive', intent: 'overall', dimensions: [] }] })
    await f.action('reference-analyze', { operationId: 'analyze', styleId: style.id }); await f.jobs.drain()
    const profile = f.repository.list('modelProfile')[0]!
    const source = z.object({ runId: z.string() }).parse(await f.action('search-start', { operationId: 'search', releaseId: profile.id, sourceId: 'images', output: { kind: 'original' }, taskBrief: 'Keep the whole vehicle.', queries: ['vehicle'], targetCount: 1 }))
    await f.jobs.drain()
    assert.equal(f.domain.require('run', source.runId).status, 'completed')
    const sourceAssessments = f.repository.list('assessment').filter(row => row.runId === source.runId)
    const potential = potentialSource ? sourceAssessments.find(row => row.stage === 'final') : undefined
    if (potentialSource) {
      assert.ok(potential && readSearchPotential(potential), JSON.stringify(sourceAssessments))
      assert.equal(f.repository.list('selection').filter(row => row.runId === source.runId).length, 0)
      await assert.rejects(f.action('wallpaper-start', { operationId: 'unqualified-whole-batch', sourceRunId: source.runId }), { code: 'invalid-input' })
      await assert.rejects(f.action('wallpaper-start', { operationId: 'foreign-potential', sourceRunId: source.runId, imageVersionIds: ['foreign-image'] }), { code: 'invalid-input' })
      f.service.config.limits.maxVisionCalls += 1
    }
    const started = z.object({ runId: z.string() }).parse(await f.action('wallpaper-start', { operationId: 'wallpaper', sourceRunId: source.runId, ...(potential ? { imageVersionIds: [potential.imageVersionId] } : {}), ...(preview ? { stopAfter: 'expansion-preview' } : {}) }))
    await f.jobs.drain()
    const run = f.domain.require('run', started.runId), state = wallpaperStateSchema.parse(dataOf(run).checkpoint.wallpaper), item = state.items[0]!
    const attempt = item.attempts.at(-1)
    assert.ok(attempt, JSON.stringify({ item, error: dataOf(run).error, requests: f.repository.list('request').filter(row => row.runId === run.id).map(row => ({ state: row.state, validation: z.object({ metadata: z.object({ validation: z.unknown().optional() }).optional() }).parse(row.data).metadata?.validation })) }))
    assert.deepEqual(f.repository.list('assessment').filter(row => row.runId === source.runId), sourceAssessments)
    return { f, run, item, attempt, reviewInputs, source, potential }
  } catch (error) { await f.cleanup(); throw error }
}

test('find-source preview freezes its stopping point before admission and never enters review or enhancement', async () => {
  const result = await execute('violated', false, true)
  try {
    const sourceRunId = z.string().parse(specOf(result.run).input.sourceRunId)
    assert.equal(result.run.status, 'completed')
    assert.equal(specOf(result.run).fixed.expansionTest, true)
    assert.equal(specOf(result.run).fixed.completeCanvasPolicy, 'provider-canvas-v1')
    assert.equal(wallpaperPromptBundleSchema.parse(specOf(result.run).fixed.prompts).plan.version, 'wallpaper-plan-v17')
    const settings = wallpaperSettingsSchema.parse(specOf(result.run).fixed.wallpaper)
    assert.equal(settings.compositionPolicy?.version, 'category-aware-v2')
    assert.equal(settings.sourceIntentPolicy?.alignment, 'subject-fill-v1')
    assert.deepEqual([settings.maxEditsPerImage, settings.maxReworks, settings.decision?.enabled, settings.clarity?.enabled, settings.backgroundResolution?.enabled], [1, 0, false, undefined, undefined])
    assert.equal(result.item.status, 'expansion-ready')
    assert.ok(result.attempt.expansionPreview)
    assert.equal(result.attempt.review, undefined)
    assert.equal(result.attempt.clarity?.enhancedOutputId, undefined)
    assert.equal(result.reviewInputs.length, 0)
    assert.equal(result.f.repository.list('selection').filter(row => row.runId === result.run.id).length, 0)
    assert.deepEqual(await result.f.action('wallpaper-start', { operationId: 'wallpaper', sourceRunId, stopAfter: 'expansion-preview' }), { runId: result.run.id })
    await assert.rejects(result.f.action('wallpaper-start', { operationId: 'wallpaper', sourceRunId }), { code: 'operation-conflict' })
  } finally { await result.f.cleanup() }
})

test('new wallpaper checks sufficient detail once and saves mapped ROI views without unnecessary enhancement', async () => {
  const result = await execute('satisfied')
  try {
    assert.equal(result.item.status, 'passed', JSON.stringify(result.item))
    assert.equal(result.attempt.clarity?.status, 'not-needed'); assert.equal(result.attempt.clarity?.enhancedOutputId, undefined)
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

test('a saved potential starts only an explicit crop subset and still requires independent final output review', async () => {
  for (const cutOff of [false, true]) {
    const result = await execute('satisfied', cutOff, false, true)
    try {
      const spec = specOf(result.run), sourceSpec = specOf(result.f.domain.require('run', result.source.runId))
      assert.deepEqual(spec.fixed.release, sourceSpec.fixed.release)
      assert.deepEqual(spec.config.limits, sourceSpec.config.limits)
      assert.deepEqual(spec.input.imageVersionIds, [result.potential!.imageVersionId])
      assert.equal(result.reviewInputs.length > 0, true)
      assert.equal(wallpaperVerdict(result.attempt.review!), cutOff ? 'reject' : 'pass')
      assert.equal(result.f.repository.list('selection').filter(row => row.runId === result.source.runId).length, 0)
      const sourceView = z.object({ resultSummary: z.object({ selected: z.number(), potentialCandidates: z.number() }), results: z.array(z.object({ resultCategory: z.string() })) }).parse(await result.f.action('run-get', { runId: result.source.runId, resultFilter: 'potential' }))
      assert.equal(sourceView.resultSummary.selected, 0)
      assert.equal(sourceView.resultSummary.potentialCandidates, 1)
      assert.deepEqual(sourceView.results.map(row => row.resultCategory), ['potential'])
    } finally { await result.f.cleanup() }
  }
})
