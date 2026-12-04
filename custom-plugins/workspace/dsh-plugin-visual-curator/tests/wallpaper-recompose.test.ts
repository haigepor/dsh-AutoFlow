/** Saved generation handles can be recomposed through the real service without another image dispatch. */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import sharp from 'sharp'
import { z } from 'zod'
import { Context } from '@deepseek-ai/cordis'
import LlmRuntime, { type ImageGenerationHandle, type ImageGenerationTask } from '@deepseek-ai/dsh-llm'
import { brandString } from '@deepseek-ai/dsh-brand'
import LocalAttachmentStore from '../../../../packages/attachment/attachment-local/src/index.ts'
import { useHistoricalWallpaperCpu, serviceFixture, registerFixtureImageCatalog } from './helpers/service-fixture.ts'
import { wallpaperFixtureResponse } from './helpers/wallpaper-response.ts'
import { BudgetLedger, dataOf, specOf, toJson, type ExecutionSpec } from '../src/host/runtime.ts'
import { assessmentSchema, selectionSchema, assetSchema, imageVersionSchema, modelProfileSchema, recipeSchema, ruleSchema, runSchema, requestSchema, type CuratorRecord, type RunRecord } from '../src/shared/model.ts'
import { importedRecords } from '../src/host/imports.ts'
import { wallpaperGenerationCount, wallpaperPlanSchema, wallpaperReviewKeys, wallpaperReviewSchema, wallpaperSettingsSchema, wallpaperStateSchema, wallpaperProgress, wallpaperViewSchema, wallpaperReworkCount } from '../src/shared/wallpaper.ts'
import { wallpaperRecovery, wallpaperBatchCanContinue } from '../src/client/wallpaper-recovery.ts'
import { wallpaperPromptBundle } from '../src/shared/wallpaper-prompts.ts'
import { wallpaperCanvasReviewPromptV4 } from '../src/shared/wallpaper-edit-prompts.ts'
import { wallpaperGeometry } from '../src/media/wallpaper-render.ts'
import { contentDigest } from '../src/domain/repository.ts'
import { createCuratorTransport } from '../src/client/transport.ts'
import { MediaError } from '../src/media/errors.ts'
import { readFile, unlink } from 'node:fs/promises'
import { join } from 'node:path'
import { espcnWeightsDigest } from '../src/shared/clarity.ts'

async function fixture({ twoSources = false, weightedPolicy = false, sessionSource = false, directCanvas = true, smallSavedOutput = false } = {}) {
  const f = await serviceFixture(undefined, { maxVisionCalls: 20 }), context = new Context(), llm = new LlmRuntime(context), attachments = new LocalAttachmentStore(context, { dshHome: f.root })
  useHistoricalWallpaperCpu(f)
  registerFixtureImageCatalog(context, llm, 'fixture-images', ['fixture-image-model'])
  f.host.llm = llm; f.host.attachments = attachments
  try {
    await f.service.initialize()
    let generationState: ImageGenerationTask['state'] = 'succeeded', rejectReview = false, startedImages = 0, offcanvasPlans = 0, styleOnlyFailure = false, invalidStyleRows = false, sourceExtent = 'complete'
    const readHandles: ImageGenerationHandle[] = [], operations: string[] = []
    const generated = await sharp({ create: { width: 1845, height: 3280, channels: 3, background: '#1933d1' } }).png().toBuffer()
    let original = await attachments.saveFile({ data: generated, name: 'saved-provider-result.png' }), previews = await attachments.saveImages([{ data: generated, mediaType: 'image/png', name: 'saved-provider-preview.png' }])
    const handle = { id: brandString<import('@deepseek-ai/dsh-llm').ImageGenerationId>('saved-generation'), provider: 'fixture-images', model: 'fixture-image-model', taskId: brandString<import('@deepseek-ai/dsh-llm').ImageGenerationTaskId>('saved-provider-task') }
    llm.startImageGeneration = async () => { startedImages++; throw new Error('Recomposition must never dispatch another image generation') }
    llm.getImageGeneration = async value => {
      readHandles.push(structuredClone(value)); assert.deepEqual(value, handle)
      return { ...handle, state: generationState, images: generationState === 'succeeded' ? [{ original, preview: previews[0]! }] : [], ...(generationState === 'failed' ? { error: { code: 'fixture-image-failed', message: 'The saved operation failed.' } } : {}) }
    }
    const request = f.http.request.bind(f.http)
    f.http.request = async (url, input) => {
      if (url.startsWith('https://vision.example.test')) {
        const messages = z.object({ messages: z.array(z.object({ role: z.string(), content: z.union([z.string(), z.array(z.object({ type: z.string(), text: z.string().optional() }))]) })) }).parse(JSON.parse(Buffer.from(input.body ?? []).toString('utf8'))).messages
        const content = messages.find(message => message.role === 'user')!.content
        assert.ok(Array.isArray(content))
        const wire = JSON.parse(content[0]!.text!)
        const descriptor = z.object({ outputSchema: z.object({ properties: z.record(z.string(), z.unknown()) }), input: z.object({ operation: z.string(), rules: z.array(z.object({ ruleId: z.string() })), images: z.array(z.object({ imageVersionId: z.string(), role: z.string() })) }) }).parse(wire)
        const operation = descriptor.input.operation
        if (operation.startsWith('wallpaper-')) {
          operations.push(operation)
          let result: unknown
          if (operation === 'wallpaper-plan') {
            const selected = state.items.find(item => item.originalId === descriptor.input.images[0]?.imageVersionId)?.attempts[0]?.plan ?? plan
            result = offcanvasPlans-- > 0 ? { ...selected, placement: { ...selected.placement, left: 10000 } } : selected
          }
          else {
            assert.equal(operation, 'wallpaper-review')
            const review = wallpaperReviewSchema.parse({ subject: 'The saved source is visible in the recomposed output.', checks: Object.fromEntries(wallpaperReviewKeys.map(key => [key, { result: rejectReview && key === 'background' || styleOnlyFailure && key === 'style' ? 'violated' : 'satisfied', reason: 'Scripted review of the supplied final pixels.' }])), issues: rejectReview ? [{ kind: 'background', reason: 'The background still needs human review.' }] : styleOnlyFailure ? [{ kind: 'style', reason: 'A preferred palette is absent.' }] : [] })
            result = descriptor.outputSchema.properties.styleResults ? { ...review, styleResults: descriptor.input.rules.slice(0, invalidStyleRows ? 0 : undefined).map(rule => ({ ruleId: rule.ruleId, result: styleOnlyFailure ? 'violated' : 'satisfied', reason: 'Actual final pixels.', evidenceImageVersionIds: [descriptor.input.images.find(image => image.role === 'actual-wallpaper')!.imageVersionId] })) } : review
            if (descriptor.outputSchema.properties.subjectIntegrity) result = { ...z.record(z.string(), z.unknown()).parse(result), reviewVersion: 'wallpaper-review-v3', subjectIntegrity: { mode: 'single', source: { extent: sourceExtent, reason: 'Independent original frame evidence.', imageVersionId: descriptor.input.images.find(image => image.role === 'wallpaper-original')!.imageVersionId }, output: { extent: sourceExtent, reason: 'Independent actual-output frame evidence.', imageVersionId: descriptor.input.images.find(image => image.role === 'actual-wallpaper')!.imageVersionId }, task: { result: 'satisfied', reason: 'The unchanged task is independently reviewed.' } } }
          }
          const reviewVersion = z.object({ const: z.string() }).safeParse(descriptor.outputSchema.properties.reviewVersion).data?.const
          if (operation === 'wallpaper-review' && (reviewVersion === 'wallpaper-review-v4' || reviewVersion === 'wallpaper-review-source-v4')) {
            const saved = z.object({ checks: z.record(z.string(), z.unknown()) }).passthrough().parse(result)
            result = { ...saved, reviewVersion: reviewVersion === 'wallpaper-review-source-v4' ? 'wallpaper-review-source-v3' : reviewVersion, checks: { ...saved.checks, clarity: { result: 'satisfied', reason: 'The actual subject is clear in this scripted fixture.' } } }
          }
          return { status: 200, headers: { 'content-type': 'application/json' }, bytes: Buffer.from(JSON.stringify({ choices: [{ message: { content: JSON.stringify(wallpaperFixtureResponse(wire, result, f.repository.list('imageVersion'))) }, finish_reason: 'stop' }] })) }
        }
      }
      return request(url, input)
    }
    const source = await sharp({ create: { width: 1000, height: 2000, channels: 3, background: '#ac3922' } }).png().toBuffer()
    const second = twoSources ? await sharp({ create: { width: 1845, height: 3280, channels: 3, background: '#367a44' } }).png().toBuffer() : undefined
    const imports = await Promise.all([source, ...second ? [second] : []].map(async (bytes, index) => importedRecords(f.profileId, f.actor, await f.files.importBytes(bytes, 'image/png'), { kind: 'local-import', description: index === 0 ? 'Saved original source' : 'Saved second source' }, 'bytes-allowed')))
    const base = { schemaVersion: 1, profileId: f.profileId, createdAt: '1970-01-01T00:00:00.000Z' }
    const rule = ruleSchema.parse({ ruleId: 'saved-palette', dimension: 'color', statement: 'Use muted green colors.', condition: {}, strength: 'preferred', stage: 'source', check: { kind: 'visual', criterion: 'Use muted green colors.' }, exceptions: [], supportRefs: [], counterRefs: [], confirmation: { status: 'suggested' } })
    const recipe = recipeSchema.parse({ ...base, id: 'saved-recipe', kind: 'recipe', visionRevision: 'saved-vision', model: 'fixture', vendorVersion: 'fixture-v1', promptVersion: 'saved-prompt', outputSchemaVersion: 'saved-schema', preprocessingVersion: 'saved-preprocessing', referenceStrategy: { maxImages: 6, maxBytes: 8_000_000 }, preferenceScale: { min: 0, max: 1, weights: {} }, unknownPolicy: 'needs-review', tieBreak: 'stable-id' })
    const profile = modelProfileSchema.parse({ ...base, id: 'saved-model-profile', kind: 'modelProfile', styleId: 'saved-style', draftId: 'saved-draft', draftRevision: 1, rules: [rule], references: [], recipe, contentDigest: contentDigest(rule), access: { kind: 'profile-library' }, analysisRunId: 'saved-analysis', referenceDigest: contentDigest(imports.map(row => row.image.blob.digest)), revision: 1, model: 'fixture', matchingPrompt: 'Use muted green colors.', groups: [], options: [{ rule, enabled: true, groupId: null, selectionSource: 'model', sourceStatement: rule.statement, reason: 'consistent' }] })
    await f.repository.commit({ aggregateId: 'saved-sources', expectedRevision: 0, operationId: 'saved-sources', request: {}, records: [...imports.flatMap(row => row.records), profile], state: {} })
    const images = imports.map(row => row.image), importedImage = imports[0]!.image, importedAsset = imports[0]!.asset
    const image = sessionSource ? imageVersionSchema.parse({ ...importedImage, id: 'session-source-image', assetId: 'session-source-asset' }) : importedImage
    const asset = sessionSource ? assetSchema.parse({ ...importedAsset, id: image.assetId, access: { kind: 'session-run', sessionId: 'source-session' } }) : importedAsset
    const savedWidth = smallSavedOutput ? 923 : 1845, savedHeight = smallSavedOutput ? 1640 : 3280
    const savedPixels = smallSavedOutput ? await sharp(generated).resize(savedWidth, savedHeight).png().toBuffer() : generated
    const stale = await f.files.importBytes(savedPixels, 'image/png'), staleOutput = imageVersionSchema.parse({ ...image, id: 'old-composition', versionKind: 'composition', parentImageVersionId: image.id, blob: stale.normalized.blob, geometry: { ...image.geometry, width: savedWidth, height: savedHeight } })
    const staleSimulation = imageVersionSchema.parse({ ...staleOutput, id: 'old-simulation' })
    const settings = wallpaperSettingsSchema.parse({ imageProvider: handle.provider, imageModel: handle.model, learningEnabled: false, maxReworks: 2, maxEditsPerImage: 2, recoveryLimitVersion: 'five-attempts-v1' })
    const plan = wallpaperPlanSchema.parse({ version: 1, imageVersionId: image.id, mode: 'single', subject: 'The original red source.', evidence: 'Actual original pixels.', priorities: [], anchors: [], truncations: [], uncertainties: [], regions: ['subject', 'critical'].map(role => ({ name: role, role, rect: { x: 0.25, y: 0.2, width: 0.3, height: 0.2 } })), placement: { scale: 1, left: 400, top: 1100 }, reason: 'Keep the protected source inside the safe region.' })
    assert.deepEqual(wallpaperGeometry(image.geometry, plan, settings).checks, [])
    const review = wallpaperReviewSchema.parse({ subject: 'Saved prior review.', checks: Object.fromEntries(wallpaperReviewKeys.map(key => [key, { result: key === 'background' ? 'violated' : 'satisfied', reason: 'Saved old review.' }])), issues: [{ kind: 'background', reason: 'Recompose the existing provider output.' }] })
    const reference = directCanvas ? await attachments.saveFile({ data: source, name: 'saved-source-reference.png' }) : undefined
    const state = wallpaperStateSchema.parse({ version: directCanvas ? 2 : 1, sourceRunId: 'source-search', skillVersion: 'fixture-skill', budgetStopped: true, items: [{ imageVersionId: image.id, originalId: image.id, familyId: asset.familyId, status: 'needs-review', edits: 2, attempts: [{ revision: 1, plan, checks: [], needsOutpaint: true, compositionMode: 'generated-canvas-v1', canvasId: image.id, maskId: image.id, analysisId: staleOutput.id, simulationId: staleSimulation.id, outputId: staleOutput.id, generation: handle, generationOperation: handle.id, editReserved: true, review,
      ...(reference ? { generationInput: { version: 'wallpaper-edit-input-v4', prompt: 'Continue the original scene across the complete canvas.', references: [{ role: 'canvas', attachmentId: reference.attachmentId, width: 1000, height: 2000 }] } } : {}),
    }] }] })
    if (twoSources) {
      const other = images.find(other => other.id !== image.id)!, otherAsset = f.domain.require('asset', other.assetId)
      const otherPlan = wallpaperPlanSchema.parse({ ...plan, imageVersionId: other.id, placement: { left: 0, top: 0, scale: 1 }, regions: plan.regions.map(region => ({ ...region, rect: { x: 0.25, y: 0.4, width: 0.3, height: 0.2 } })) })
      state.items.push({ imageVersionId: other.id, originalId: other.id, familyId: otherAsset.familyId, status: 'technical-failed', failedStep: 'reviewing', edits: 0, attempts: [{ revision: 1, plan: otherPlan, checks: [], needsOutpaint: false }] })
    }
    const prompts = { ...wallpaperPromptBundle('wallpaper-review-v1', 'wallpaper-plan-v2'), ...(directCanvas ? { review: { version: 'wallpaper-review-source-v4', text: wallpaperCanvasReviewPromptV4 } } : {}), outpaint: { version: directCanvas ? 'wallpaper-outpaint-v5' : 'wallpaper-outpaint-v1', text: 'Saved complete-canvas editing instructions.' } }
    const spec: ExecutionSpec = { kind: 'crop', config: f.service.config, input: { workflow: directCanvas ? 'wallpaper-direct-v1' : 'wallpaper-v1', operationId: 'old-wallpaper', sourceRunId: state.sourceRunId, imageVersionIds: state.items.map(item => item.imageVersionId), taskBrief: 'Verify the saved provider canvas.', targetCount: state.items.length }, fixed: {
      ...(sessionSource ? { sourceSessionId: 'source-session' } : {}),
      ...(directCanvas ? { completeCanvasPolicy: 'provider-canvas-v1', reviewOrder: 'final-output-only-v1', directPolicy: { version: 'source-faithful-v2', promptDigest: contentDigest(prompts) }, directCrop: { version: 'direct-crop-v1', name: 'Saved direct-original crop', origin: 'local', inputDigest: contentDigest('saved-wallpaper') } } : {}),
      release: toJson(profile), ...(weightedPolicy ? { executionRecipe: toJson({ ...profile.recipe, styleMatching: { version: 2, minSatisfiedRatio: 0.75 } }) } : {}), wallpaper: toJson(settings), skill: { id: 'fixture-skill', content: 'Keep the original subject visible.' }, prompts: toJson(prompts),
    }, specDigest: contentDigest('saved-wallpaper') }
    const old = runSchema.parse({ schemaVersion: 1, profileId: f.profileId, id: 'old-wallpaper', createdAt: '1970-01-01T00:00:00.000Z', kind: 'run', owner: { kind: 'profile' }, revision: 1, status: 'completed', stage: 'finalizing', outcome: 'source-exhausted', spec: toJson(spec), data: { attemptId: 'old-attempt', attempts: 1, budget: { ...new BudgetLedger(spec.config.limits).snapshot(), vision: 5, search: 2, downloadBytes: 1234 }, checkpoint: { wallpaper: toJson(state) }, counts: {}, warnings: [], requestIds: [], resultIds: [] } })
    const sourceRun = runSchema.parse({ ...old, id: state.sourceRunId, spec: toJson({ ...spec, kind: 'search', input: { taskBrief: 'Saved source search.', targetCount: state.items.length } }) })
    await f.repository.commit({ aggregateId: 'saved-wallpaper', expectedRevision: 0, operationId: 'saved-wallpaper', request: {}, records: [sourceRun, old, staleOutput, staleSimulation, ...(sessionSource ? [asset, image] : [])], state: {} })
    operations.length = 0
    return { f, old, state, image, handle, operations, readHandles, async setGenerated(bytes: Uint8Array) { original = await attachments.saveFile({ data: bytes, name: 'saved-provider-result.png' }); previews = await attachments.saveImages([{ data: bytes, mediaType: 'image/png', name: 'saved-provider-preview.png' }]) }, setSourceExtent(value: string) { sourceExtent = value }, setReviewRejected() { rejectReview = true }, setStyleOnlyFailure() { styleOnlyFailure = true }, setInvalidStyleRows() { invalidStyleRows = true }, setOffcanvasPlans(n: number) { offcanvasPlans = n }, setGenerationFailed() { generationState = 'failed' }, setGenerationState(value: ImageGenerationTask['state']) { generationState = value }, get startedImages() { return startedImages }, async cleanup() { await f.cleanup(); await context.fiber.dispose() } }
  } catch (error) { await f.cleanup(); await context.fiber.dispose(); throw error }
}

for (const [extent, expected] of [['complete', 'passed'], ['cut-off', 'rejected'], ['unknown', 'needs-review']] as const) test(`saved-output review uses current subject evidence (${extent}) without image generation or historical writes`, async () => {
  const f = await fixture({ twoSources: true })
  try {
    f.setSourceExtent(extent)
    const previous = structuredClone(f.old), other = structuredClone(f.state.items[1])
    const outputId = f.state.items[0]!.attempts[0]!.outputId!
    const args = { runId: f.old.id, operationId: `review-existing-${extent}`, review: { outputId } }
    const receipt = z.object({ runId: z.string() }).parse(await f.f.action('wallpaper-continue', args))
    assert.deepEqual(await f.f.action('wallpaper-continue', args), receipt)
    await f.f.jobs.drain()
    const child = f.f.domain.require('run', receipt.runId), spec = specOf(child), state = wallpaperStateSchema.parse(dataOf(child).checkpoint.wallpaper), item = state.items[0]!, attempt = item.attempts.at(-1)!
    assert.equal(item.status, expected, JSON.stringify({ reason: item.reason, errorCode: item.errorCode, runError: dataOf(child).error }))
    assert.equal(attempt.outputId, outputId); assert.equal(item.edits, 2)
    assert.deepEqual(state.items[1], other)
    assert.deepEqual(f.f.domain.require('run', f.old.id), previous)
    assert.equal(z.object({ review: z.object({ version: z.string() }) }).parse(spec.fixed.prompts).review.version, 'wallpaper-review-source-v4')
    assert.equal(spec.config.vision.model, f.f.service.config.vision.model)
    assert.deepEqual(f.operations, ['wallpaper-review']); assert.equal(f.startedImages, 0); assert.deepEqual(f.readHandles, [])
    const result = wallpaperViewSchema.parse(await f.f.action('wallpaper-read', { sourceRunId: f.state.sourceRunId, runId: child.id }))
    assert.equal(result.state.items[0]?.attempts.at(-1)?.outputId, outputId)
    assert.equal(result.state.items[0]?.status, expected)
    assert.ok(result.resources[outputId])
    const pinned = wallpaperViewSchema.parse(await f.f.action('wallpaper-read', { sourceRunId: f.state.sourceRunId, runId: f.old.id }))
    assert.equal(pinned.runId, f.old.id)
    assert.deepEqual(pinned.state.items, f.state.items)
    assert.equal(dataOf(child).budget.vision, 1)
  } finally { await f.cleanup() }
})

test('saved-output review rejects a foreign artifact without creating a task', async () => {
  const f = await fixture()
  try {
    const runs = f.f.repository.list('run').length
    await assert.rejects(f.f.action('wallpaper-continue', { runId: f.old.id, operationId: 'foreign-review', review: { outputId: f.image.id } }), { code: 'constraint-conflict', stage: 'wallpaper-review' })
    assert.equal(f.f.repository.list('run').length, runs)
    assert.deepEqual(f.f.domain.require('run', f.old.id), f.old)
  } finally { await f.cleanup() }
})

test('single-image reads include a small preview directory without loading the other images plans or changing saved work',async()=>{
  const f=await fixture({ twoSources: true })
  try{
    const view=wallpaperViewSchema.parse(await f.f.action('wallpaper-read',{sourceRunId:f.state.sourceRunId,offset:0,limit:1}))
    assert.equal(view.state.items.length,1);assert.equal(view.itemIndex?.length,2)
    for(const item of view.itemIndex!){
      assert(item.previewPath)
      const id=new URL(item.previewPath,'https://owner.example').searchParams.get('imageVersionId')!
      assert.equal(f.f.domain.require('imageVersion',id).versionKind,'preview')
      assert.notEqual(id,view.state.items.find(row=>row.imageVersionId===item.imageVersionId)?.originalId)
    }
    assert.equal(Object.keys(view.sourceImages).length,1)
    assert.deepEqual(f.f.domain.require('run',f.old.id),f.old)
    assert.equal(f.startedImages,0)
  }finally{await f.cleanup()}
})

test('recomposition reuses the complete provider canvas and preserves immutable history', async () => {
  const f = await fixture({ directCanvas: true, smallSavedOutput: true })
  try {
    const input = { runId: f.old.id, operationId: 'recompose', recompose: { imageVersionId: f.image.id, revision: 1, mode: 'generated-canvas-v1' } }
    const started = z.object({ runId: z.string() }).parse(await f.f.action('wallpaper-continue', input))
    const repeated = z.object({ runId: z.string() }).parse(await f.f.action('wallpaper-continue', input))
    assert.equal(repeated.runId, started.runId)
    await f.f.jobs.drain()
    const settledRetry = z.object({ runId: z.string() }).parse(await f.f.action('wallpaper-continue', input))
    assert.equal(settledRetry.runId, started.runId)
    const run = f.f.domain.require('run', started.runId), spec = specOf(run), initial = wallpaperStateSchema.parse(spec.fixed.initialWallpaperState), saved = wallpaperStateSchema.parse(dataOf(run).checkpoint.wallpaper), item = saved.items[0]!, attempt = item.attempts.at(-1)!
    assert.equal(spec.input.continuationKind, 'recompose')
    assert.deepEqual(spec.fixed.prompts, specOf(f.old).fixed.prompts)
    assert.equal(initial.items[0]!.attempts.length, 2)
    assert.deepEqual(initial.items[0]!.attempts[0], f.state.items[0]!.attempts[0])
    assert.equal(initial.items[0]!.attempts[1]!.outputId, undefined)
    assert.equal(initial.items[0]!.attempts[1]!.review, undefined)
    assert.equal(initial.items[0]!.attempts[1]!.analysisId, undefined)
    assert.equal(initial.items[0]!.attempts[1]!.simulationId, undefined)
    assert.equal(item.edits, 2); assert.equal(item.attempts.length, 2); assert.equal(attempt.revision, 2)
    assert.deepEqual(attempt.generation, f.handle)
    assert.equal(item.status, 'passed'); assert.equal(f.startedImages, 0); assert.ok(f.readHandles.length > 0)
    const receipt = wallpaperViewSchema.parse(await f.f.action('wallpaper-read', { sourceRunId: f.state.sourceRunId, runId: run.id }))
    assert.equal(spec.input.continuationOf, f.old.id)
    assert.equal(spec.input.recomposedImageId, f.image.id)
    assert.equal(receipt.state.items[0]?.attempts.at(-1)?.outputId, attempt.outputId)
    const qualification = f.f.repository.list('selection').find(row => row.runId === run.id)!
    const assessment = f.f.domain.require('assessment', qualification.assessmentId)
    assert.equal(assessment.imageVersionId, attempt.outputId)
    const inherited = z.object({ reusedQualification: z.unknown().optional() }).parse(assessment.data).reusedQualification
    assert.equal(inherited, undefined)
    const expected = JSON.parse(await readFile(new URL('./fixtures/wallpaper-continuation-receipt.expected.json', import.meta.url), 'utf8'))
    assert.deepEqual({ kind: spec.input.continuationKind, cumulativeImageEdits: item.edits, inherited: inherited !== undefined, newGenerations: f.startedImages }, expected.recompose)
    assert.deepEqual(f.operations, ['wallpaper-review'])
    assert.equal(dataOf(run).budget.vision, 1); assert.equal(dataOf(run).budget.search, 0); assert.equal(dataOf(run).budget.downloadBytes, 0)
    assert.deepEqual(f.f.domain.require('run', f.old.id), f.old)
    const output = f.f.domain.require('imageVersion', attempt.outputId!), oldOutput = f.f.domain.require('imageVersion', f.state.items[0]!.attempts[0]!.outputId!)
    assert.notEqual(output.blob.digest, oldOutput.blob.digest)
    const bytes = await f.f.files.read(output.blob), pixel = await sharp(bytes).extract({ left: 700, top: 1700, width: 1, height: 1 }).removeAlpha().raw().toBuffer()
    assert.deepEqual([...pixel], [25, 51, 209], 'The protected area retains the provider canvas pixels')
    assert.deepEqual([output.geometry.width, output.geometry.height], [1845, 3280])
    const transport = createCuratorTransport({ baseUrl: 'https://owner.example/', signal: new AbortController().signal,
      fetch: async (url, options) => {
        assert.equal(String(url), 'https://owner.example/api/visual-curator/data')
        assert.equal(options?.credentials, 'same-origin')
        const response = await f.f.service.data(new Request(url, options))
        assert.equal(response.status, 200)
        assert.equal(response.headers.get('cache-control'), 'private, no-store')
        return response
      },
    })
    const view = await transport.invoke('wallpaper-read', { sourceRunId: f.state.sourceRunId, runId: run.id })
    assert.equal(z.object({ runId: z.string() }).parse(await transport.invoke('wallpaper-continue', input)).runId, started.runId)
    assert.equal(f.startedImages, 0, 'An HTTP retry retains the accepted recomposition receipt')
    const projected = z.object({ resources: z.record(z.string(), z.string()), previewResources: z.record(z.string(), z.string()) }).parse(view)
    assert.notEqual(projected.previewResources[output.id], projected.resources[output.id])
    const small = f.f.domain.require('imageVersion', `${output.id}:preview`)
    assert.deepEqual([small.geometry.width, small.geometry.height], [720, 1280])
    assert.equal(small.parentImageVersionId, output.id)
    assert.notEqual(attempt.analysisId, f.state.items[0]!.attempts[0]!.analysisId)
    assert.equal((await sharp(bytes).stats()).isOpaque, true)
    assert.equal(f.f.repository.list('selection').filter(row => row.runId === started.runId).length, 1)
  } finally { await f.cleanup() }
})

test('recomposition rejection stops for human review without replanning or another generation', async () => {
  const f = await fixture({ directCanvas: true }); f.setReviewRejected()
  try {
    const { runId } = z.object({ runId: z.string() }).parse(await f.f.action('wallpaper-continue', { runId: f.old.id, operationId: 'reject-recomposition', recompose: { imageVersionId: f.image.id, revision: 1, mode: 'generated-canvas-v1' } }))
    await f.f.jobs.drain()
    const run = f.f.domain.require('run', runId), item = wallpaperStateSchema.parse(dataOf(run).checkpoint.wallpaper).items[0]!
    assert.equal(run.status, 'completed'); assert.equal(item.status, 'needs-review'); assert.equal(item.attempts.length, 2); assert.equal(item.edits, 2)
    assert.equal(item.attempts.at(-1)!.review!.checks.background.result, 'violated')
    assert.deepEqual(f.operations, ['wallpaper-review']); assert.equal(f.startedImages, 0)
    assert.equal(f.f.repository.list('selection').filter(row => row.runId === runId).length, 0)
    assert.deepEqual(f.f.domain.require('run', f.old.id), f.old)
  } finally { await f.cleanup() }
})

test('a failed saved generation cannot be replaced by a new image dispatch', async () => {
  const f = await fixture({ directCanvas: true }); f.setGenerationFailed()
  try {
    const { runId } = z.object({ runId: z.string() }).parse(await f.f.action('wallpaper-continue', { runId: f.old.id, operationId: 'failed-recomposition', recompose: { imageVersionId: f.image.id, revision: 1, mode: 'generated-canvas-v1' } }))
    await f.f.jobs.drain()
    const item = wallpaperStateSchema.parse(dataOf(f.f.domain.require('run', runId)).checkpoint.wallpaper).items[0]!
    assert.equal(item.status, 'technical-failed'); assert.equal(item.failedStep, 'rendering'); assert.equal(item.attempts.length, 2); assert.equal(item.edits, 2)
    assert.equal(item.attempts.at(-1)!.outputId, undefined); assert.equal(f.startedImages, 0); assert.deepEqual(f.operations, [])
    assert.deepEqual(f.f.domain.require('run', f.old.id), f.old)
  } finally { await f.cleanup() }
})

test('recomposition refuses missing receipts, active tasks and retired overlays before running work', async () => {
  const f = await fixture({ directCanvas: true })
  try {
    for (const mode of ['missing-receipt', 'active', 'saved-overlay'] as const) {
      const state = structuredClone(f.state)
      if (mode === 'missing-receipt') delete state.items[0]!.attempts[0]!.generation
      if (mode === 'saved-overlay') state.items[0]!.attempts[0]!.compositionMode = 'protected-context-v2'
      const old: RunRecord = { ...f.old, id: runSchema.shape.id.parse(`old-${mode}`), ...(mode === 'active' ? { status: 'running' } : {}), data: toJson({ ...dataOf(f.old), checkpoint: { wallpaper: toJson(state) } }) }
      await f.f.repository.commit({ aggregateId: `seed-${mode}`, expectedRevision: 0, operationId: `seed-${mode}`, request: {}, records: [old], state: {} })
      const before = f.f.repository.list('run').length
      await assert.rejects(f.f.action('wallpaper-continue', { runId: old.id, operationId: `refused-${mode}`, recompose: { imageVersionId: f.image.id, revision: 1, mode: 'generated-canvas-v1' } }), { code: 'constraint-conflict' }, mode)
      assert.equal(f.f.repository.list('run').length, before, mode)
      assert.deepEqual(f.f.domain.require('run', old.id), old)
    }
    assert.equal(f.startedImages, 0); assert.deepEqual(f.readHandles, []); assert.deepEqual(f.operations, [])
  } finally { await f.cleanup() }
})

test('a historical overlay receipt still resolves while a new overlay request is refused', async () => {
  const f = await fixture()
  try {
    const spec = specOf(f.old), state = structuredClone(f.state)
    state.items[0]!.attempts[0]!.compositionMode = 'source-edge-v1'
    const old = runSchema.parse({ ...f.old, data: toJson({ ...dataOf(f.old), checkpoint: { wallpaper: toJson(state) } }) })
    const legacyReceipt = runSchema.parse({ ...old, id: 'old-receipt-without-new-keys', spec: toJson({ ...spec, input: { ...spec.input, operationId: 'old-receipt', continuationOf: old.id, continuationKind: 'recompose', recomposedImageId: f.image.id, recomposedRevision: '1' } }) })
    await f.f.repository.commit({ aggregateId: 'saved-wallpaper', expectedRevision: 1, operationId: 'seed-legacy-receipt', request: {}, records: [old, legacyReceipt], state: {} })
    const before = f.f.repository.list('run').length
    await assert.rejects(f.f.action('wallpaper-continue', { runId: old.id, operationId: 'ineligible-current', recompose: { imageVersionId: f.image.id, revision: 1, reviewPolicy: 'current' } }), { code: 'constraint-conflict', stage: 'wallpaper-recompose' })
    assert.deepEqual(await f.f.action('wallpaper-continue', { runId: old.id, operationId: 'old-receipt', recompose: { imageVersionId: f.image.id, revision: 1 } }), { runId: legacyReceipt.id })
    assert.equal(f.f.repository.list('run').length, before)
    assert.deepEqual(f.f.domain.require('run', legacyReceipt.id), legacyReceipt)
    assert.deepEqual(f.operations, []); assert.deepEqual(f.readHandles, []); assert.equal(f.startedImages, 0)
  } finally { await f.cleanup() }
})

test('same-image recovery updates the child review and leaves unrelated pending items untouched', async () => {
  const f = await fixture({ twoSources: true, weightedPolicy: true })
  try {
    const state = structuredClone(f.state), other = state.items[1]!
    other.status = 'rendering'; other.attempts = []; delete other.failedStep
    const old = runSchema.parse({ ...f.old, id: 'stopped-with-pending', data: toJson({ ...dataOf(f.old), checkpoint: { wallpaper: toJson(state) } }) })
    await f.f.repository.commit({ aggregateId: old.id, expectedRevision: 0, operationId: old.id, request: {}, records: [old], state: {} })
    const input = { runId: old.id, operationId: 'context-current', review: { outputId: state.items[0]!.attempts[0]!.outputId! } }
    const receipt = z.object({ runId: z.string() }).parse(await f.f.action('wallpaper-continue', input)); await f.f.jobs.drain()
    const child = f.f.domain.require('run', receipt.runId), spec = specOf(child), saved = wallpaperStateSchema.parse(dataOf(child).checkpoint.wallpaper), attempt = saved.items[0]!.attempts.at(-1)!
    assert.equal(attempt.compositionMode, 'generated-canvas-v1'); assert.equal(attempt.outputId, input.review.outputId); assert.equal(saved.items[0]!.status, 'passed'); assert.equal(saved.budgetStopped, true)
    assert.deepEqual(saved.items[1], other); assert.deepEqual(attempt.generation, f.handle); assert.equal(attempt.canvasId, f.state.items[0]!.attempts[0]!.canvasId); assert.equal(attempt.maskId, f.state.items[0]!.attempts[0]!.maskId)
    assert.equal(wallpaperProgress(saved).rendering, 1); assert.equal(wallpaperProgress(saved, f.image.id).rendering, 0); assert.equal(wallpaperProgress(saved, f.image.id).passed, 1)
    const scoped = z.object({ counts: z.record(z.string(), z.number()), total: z.number() }).parse(await f.f.action('wallpaper-read', { sourceRunId: state.sourceRunId }))
    assert.equal(scoped.counts.rendering, 0); assert.equal(scoped.total, 2)
    assert.equal(z.object({ review: z.object({ version: z.string() }) }).parse(spec.fixed.prompts).review.version, 'wallpaper-review-source-v4')
    assert.deepEqual(specOf(old).fixed.prompts, specOf(f.old).fixed.prompts)
    assert.ok(attempt.review); assert.deepEqual(f.operations, ['wallpaper-review']); assert.equal(f.startedImages, 0)
    const report = wallpaperViewSchema.parse(await f.f.action('wallpaper-read', { sourceRunId: state.sourceRunId, runId: child.id, limit: 2 }))
    assert.equal(report.state.items[1]?.status, 'rendering')
    assert.deepEqual(await f.f.action('wallpaper-continue', input), receipt)
    await assert.rejects(f.f.action('wallpaper-continue', { ...input, review: { outputId: 'different-output' } }), { code: 'operation-conflict' })
    assert.deepEqual(f.f.domain.require('run', old.id), old)
  } finally { await f.cleanup() }
})

test('historical style wallpaper retains its saved rules and outputs while refusing new processing', async () => {
  const f = await fixture({ directCanvas: false, weightedPolicy: true })
  try {
    const before = contentDigest({ runs: f.f.repository.list('run'), images: f.f.repository.list('imageVersion'), profiles: f.f.repository.list('modelProfile') })
    const outputId = f.state.items[0]!.attempts[0]!.outputId!
    const view = wallpaperViewSchema.parse(await f.f.action('wallpaper-read', { sourceRunId: f.state.sourceRunId, runId: f.old.id }))
    assert.deepEqual(view.state.items, f.state.items)
    assert.ok(view.resources[outputId]); assert.ok(view.sourceImages[f.image.id])
    const savedProfile = modelProfileSchema.parse(specOf(f.old).fixed.release)
    assert.equal(savedProfile.rules[0]?.statement, 'Use muted green colors.')
    for (const [index, action] of [{}, { review: { outputId } }, { recompose: { imageVersionId: f.image.id, revision: 1, mode: 'generated-canvas-v1' } }].entries()) {
      await assert.rejects(f.f.action('wallpaper-continue', { runId: f.old.id, operationId: 'read-only-history-' + index, ...action }), { code: 'constraint-conflict', stage: 'wallpaper' })
    }
    assert.equal(contentDigest({ runs: f.f.repository.list('run'), images: f.f.repository.list('imageVersion'), profiles: f.f.repository.list('modelProfile') }), before)
    assert.equal(f.f.repository.list('request').length, 0)
    assert.equal(f.startedImages, 0); assert.deepEqual(f.operations, []); assert.deepEqual(f.readHandles, [])
  } finally { await f.cleanup() }
})

test('schema-valid off-canvas model plans are retained and bounded; a committed legacy plan is reused before a new round', async () => {
  const f = await fixture({ twoSources: true })
  try {
    const seed = async (id: string, legacy: boolean) => {
      const state = structuredClone(f.state), other = state.items[1]!, valid = other.attempts[0]!.plan
      state.items = [{ ...other, status: 'technical-failed', failedStep: 'planning', attempts: [] }]
      const old = runSchema.parse({ ...f.old, id, createdAt: new Date().toISOString(), data: toJson({ ...dataOf(f.old), checkpoint: { wallpaper: toJson(state) } }) })
      const records: CuratorRecord[] = [old]
      if (legacy) {
        const bundle = { operation: 'wallpaper-plan', requestId: `${id}:${other.imageVersionId}:plan:1` }
        records.push(requestSchema.parse({ schemaVersion: 1, profileId: f.f.profileId, id: `${id}-request`, kind: 'request', createdAt: old.createdAt, runId: id, state: 'committed', requestDigest: contentDigest(bundle), data: { bundle, output: { ...valid, placement: { ...valid.placement, left: 10000 } } } }))
      }
      await f.f.repository.commit({ aggregateId: id, expectedRevision: 0, operationId: id, request: {}, records, state: {} })
      return old
    }
    f.setOffcanvasPlans(1)
    const old = await seed('bad-then-valid', false), receipt = z.object({ runId: z.string() }).parse(await f.f.action('wallpaper-continue', { runId: old.id, operationId: 'correct-plan' })); await f.f.jobs.drain()
    const state = wallpaperStateSchema.parse(dataOf(f.f.domain.require('run', receipt.runId)).checkpoint.wallpaper), attempts = state.items[0]!.attempts
    assert.deepEqual(attempts[0]!.checks, ['source-outside-canvas']); assert.equal(attempts[0]!.analysisId, undefined); assert.equal(attempts.length, 2); assert.equal(state.items[0]!.status, 'passed')
    assert.deepEqual(f.operations, ['wallpaper-plan', 'wallpaper-plan', 'wallpaper-review']); assert.equal(f.startedImages, 0)
    const completed = wallpaperViewSchema.parse(await f.f.action('wallpaper-read', { sourceRunId: f.state.sourceRunId, runId: receipt.runId }))
    assert.equal(completed.counts.attention, 0)
    assert.ok(completed.state.items.every(item => item.status === 'passed'))
    f.operations.length = 0
    const legacy = await seed('legacy-bad', true)
    let ancestor = legacy
    for (const number of [1, 2]) {
      const inheritedSpec = specOf(ancestor), next = runSchema.parse({ ...ancestor, id: `recomposed-descendant-${number}`, createdAt: new Date().toISOString(), spec: toJson({ ...inheritedSpec, input: { ...inheritedSpec.input, continuationKind: 'recompose', continuationOf: ancestor.id, operationId: `ancestor-${number}`, recomposedImageId: f.image.id } }) })
      await f.f.repository.commit({ aggregateId: next.id, expectedRevision: 0, operationId: next.id, request: {}, records: [next], state: {} }); ancestor = next
    }
    const recovered = z.object({ runId: z.string() }).parse(await f.f.action('wallpaper-continue', { runId: ancestor.id, operationId: 'reuse-plan' })); await f.f.jobs.drain()
    const child = f.f.domain.require('run', recovered.runId), saved = wallpaperStateSchema.parse(dataOf(child).checkpoint.wallpaper)
    assert.equal(saved.items[0]!.status, 'passed'); assert.deepEqual(saved.items[0]!.attempts[0]!.checks, ['source-outside-canvas']); assert.deepEqual(f.operations, ['wallpaper-plan', 'wallpaper-review']); assert.equal(dataOf(child).budget.vision, 2)
    assert.equal(z.record(z.string(), z.string()).parse(specOf(child).fixed.recoveredPlanRequests)[saved.items[0]!.imageVersionId], 'legacy-bad-request')
    assert.deepEqual(f.f.domain.require('run', legacy.id), legacy); assert.deepEqual(f.f.domain.require('run', ancestor.id), ancestor)
    f.operations.length = 0; f.setOffcanvasPlans(10)
    const bounded = await seed('all-outside', false), last = z.object({ runId: z.string() }).parse(await f.f.action('wallpaper-continue', { runId: bounded.id, operationId: 'bounded-plan' })); await f.f.jobs.drain()
    const lastItem = wallpaperStateSchema.parse(dataOf(f.f.domain.require('run', last.runId)).checkpoint.wallpaper).items[0]!
    assert.equal(lastItem.status, 'needs-review'); assert.equal(lastItem.attempts.length, 3); assert.deepEqual(f.operations, ['wallpaper-plan', 'wallpaper-plan', 'wallpaper-plan']); assert.equal(f.startedImages, 0)
    const report = wallpaperViewSchema.parse(await f.f.action('wallpaper-read', { sourceRunId: f.state.sourceRunId, runId: last.runId }))
    assert.equal(report.counts.attention, 1); assert.equal(report.state.items.length, 1)
    const attention = report.state.items[0]!
    assert.equal(attention.imageVersionId, lastItem.imageVersionId)
    assert.ok(report.sourceImages[attention.imageVersionId])
    assert.deepEqual({ status: attention.status, reason: attention.reason, revision: attention.attempts.at(-1)?.revision, checks: attention.attempts.at(-1)?.checks }, { status: 'needs-review', reason: 'rework-limit', revision: 3, checks: ['source-outside-canvas'] })
    assert.equal(attention.attempts.at(-1)?.outputId, undefined)
  } finally { await f.cleanup() }
})

test('private media quota preserves committed history and persists its safe cause', async () => {
  const f = await fixture({ directCanvas: true })
  try {
    const importBytes = f.f.files.importBytes.bind(f.f.files)
    f.f.files.importBytes = async () => { throw new MediaError('budget-exhausted', 'media', false, 'The private media storage limit is exhausted.', 'Increase the storage limit or choose a smaller import.') }
    const receipt = z.object({ runId: z.string() }).parse(await f.f.action('wallpaper-continue', { runId: f.old.id, operationId: 'quota', recompose: { imageVersionId: f.image.id, revision: 1, mode: 'generated-canvas-v1' } })); await f.f.jobs.drain()
    const run = f.f.domain.require('run', receipt.runId), data = dataOf(run), state = wallpaperStateSchema.parse(data.checkpoint.wallpaper)
    assert.equal(run.outcome, 'budget-exhausted'); assert.equal(state.budgetStopped, true); assert.equal(data.error?.stage, 'media'); assert.match(data.error!.safeMessage, /private media storage/)
    assert.ok(data.warnings.some(message => message.includes('private media storage'))); assert.ok(f.f.domain.require('imageVersion', f.state.items[0]!.attempts[0]!.outputId!)); assert.deepEqual(f.f.domain.require('run', f.old.id), f.old); assert.equal(f.startedImages, 0)
    const item = state.items[0]!
    assert.equal(item.status, 'technical-failed'); assert.equal(item.failedStep, 'rendering'); assert.equal(item.errorCode, 'budget-exhausted'); assert.equal(item.reason, data.error!.safeMessage)
    f.f.files.importBytes = importBytes
    const resumed = z.object({ runId: z.string() }).parse(await f.f.action('wallpaper-continue', { runId: run.id, operationId: 'quota-recovery', retryImage: { imageVersionId: item.imageVersionId, revision: item.attempts.at(-1)!.revision, step: 'rendering' } }))
    await f.f.jobs.drain()
    const recovered = wallpaperStateSchema.parse(dataOf(f.f.domain.require('run', resumed.runId)).checkpoint.wallpaper).items[0]!
    assert.equal(recovered.status, 'passed'); assert.equal(recovered.edits, item.edits); assert.equal(f.startedImages, 0)
    assert.deepEqual(recovered.attempts.at(-1)!.generation, item.attempts.at(-1)!.generation)
  } finally { await f.cleanup() }
})

test('manual JSON replans reject unsafe source geometry before creating work and retain valid and accepted revisions', async () => {
  const f = await fixture()
  try {
    const plan = f.state.items[0]!.attempts[0]!.plan
    const cases = [
      { name: 'above-safe-area', placement: { ...plan.placement, top: 0 }, code: 'constraint-conflict', stage: 'wallpaper-replan' },
      { name: 'critical', placement: { ...plan.placement, left: 0 }, code: 'constraint-conflict', stage: 'wallpaper-replan' },
      { name: 'off-canvas', placement: { ...plan.placement, left: 1846 }, code: 'invalid-input', stage: 'wallpaper-layout' },
    ]
    assert.deepEqual(wallpaperGeometry(f.image.geometry, { ...plan, placement: { ...plan.placement, top: 650 } }, wallpaperSettingsSchema.parse(specOf(f.old).fixed.wallpaper)).checks, [], 'Without an explicit clock rule, safe content needs no extra clock buffer')
    const runs = f.f.repository.list('run').length, requests = f.f.repository.list('request').length
    for (const sample of cases) {
      await assert.rejects(f.f.action('wallpaper-plan-update', { runId: f.old.id, imageVersionId: f.image.id, operationId: `manual-invalid-${sample.name}`, plan: toJson({ ...plan, placement: sample.placement }) }), { code: sample.code, stage: sample.stage }, sample.name)
      assert.equal(f.f.repository.list('run').length, runs)
      assert.equal(f.f.repository.list('request').length, requests)
      assert.deepEqual(f.f.domain.require('run', f.old.id), f.old)
    }
    assert.equal(f.startedImages, 0); assert.deepEqual(f.readHandles, []); assert.deepEqual(f.operations, [])
    const input = { runId: f.old.id, imageVersionId: f.image.id, operationId: 'manual-valid', plan: toJson(plan) }
    const started = z.object({ runId: z.string() }).parse(await f.f.action('wallpaper-plan-update', input))
    const repeated = z.object({ runId: z.string() }).parse(await f.f.action('wallpaper-plan-update', input))
    assert.equal(repeated.runId, started.runId)
    await f.f.jobs.drain()
    const child = f.f.domain.require('run', started.runId), initial = wallpaperStateSchema.parse(specOf(child).fixed.initialWallpaperState)
    assert.deepEqual(initial.items[0]!.attempts.at(-1)!.plan, plan)
    assert.deepEqual(initial.items[0]!.attempts.at(-1)!.checks, [])
    assert.deepEqual(f.f.domain.require('run', f.old.id), f.old)
    const invalid = { ...plan, placement: { ...plan.placement, top: 0 } }, operationId = 'legacy-manual-accepted'
    const spec = specOf(f.old), legacy = runSchema.parse({ ...f.old, id: 'legacy-manual-child', spec: toJson({ ...spec, input: { ...spec.input, operationId, continuationKind: 'replan', continuationOf: f.old.id, replacementImageId: f.image.id, replacementPlanDigest: contentDigest(invalid) } }) })
    await f.f.repository.commit({ aggregateId: 'legacy-manual-child', expectedRevision: 0, operationId: 'seed-legacy-manual-child', request: {}, records: [legacy], state: {} })
    const beforeReplay = f.f.repository.list('run').length
    assert.deepEqual(await f.f.action('wallpaper-plan-update', { runId: f.old.id, imageVersionId: f.image.id, operationId, plan: toJson(invalid) }), { runId: legacy.id })
    assert.equal(f.f.repository.list('run').length, beforeReplay)
  } finally { await f.cleanup() }
})

test('an explicit owner plan remains available after automatic replans stop and does not replenish image edits', async () => {
  const f = await fixture()
  try {
    const saved = structuredClone(f.state), item = saved.items[0]!, first = item.attempts[0]!
    item.attempts = [1, 2, 3].map(revision => ({ ...structuredClone(first), revision }))
    item.reason = 'rework-limit'
    const old = runSchema.parse({ ...f.old, revision: f.old.revision + 1, data: toJson({ ...dataOf(f.old), checkpoint: { wallpaper: toJson(saved) } }) })
    await f.f.repository.commit({ aggregateId: 'saved-wallpaper', expectedRevision: 1, operationId: 'seed-exhausted-plans', request: {}, records: [old], state: {} })
    const input = { runId: old.id, imageVersionId: item.imageVersionId, operationId: 'owner-corrected-after-limit', plan: toJson(first.plan), backgroundPolicy: 'current' }
    const started = z.object({ runId: z.string() }).parse(await f.f.action('wallpaper-plan-update', input))
    assert.deepEqual(await f.f.action('wallpaper-plan-update', input), started)
    const child = f.f.domain.require('run', started.runId), spec = specOf(child), initial = wallpaperStateSchema.parse(spec.fixed.initialWallpaperState)
    assert.equal(wallpaperSettingsSchema.parse(spec.fixed.wallpaper).maxReworks, 2)
    assert.equal(initial.items[0]!.attempts.length, 4)
    assert.equal(initial.items[0]!.edits, 2)
    assert.equal(initial.items[0]!.attempts.at(-1)!.compositionMode, 'generated-canvas-v1')
    assert.equal(z.object({ outpaint: z.object({ version: z.string() }) }).parse(spec.fixed.prompts).outpaint.version, 'wallpaper-outpaint-v6')
    assert.deepEqual(initial.items[0]!.attempts.slice(0, 3), item.attempts)
    await f.f.jobs.drain()
    const result = wallpaperStateSchema.parse(dataOf(f.f.domain.require('run', started.runId)).checkpoint.wallpaper)
    assert.equal(result.items[0]!.status, 'needs-review')
    assert.equal(result.items[0]!.reason, 'edit-limit')
    assert.equal(result.items[0]!.edits, 2)
    assert.equal(f.startedImages, 0)
    assert.deepEqual(f.operations, [])
    assert.deepEqual(f.f.domain.require('run', old.id), old)
  } finally { await f.cleanup() }
})

test('an old generation cannot be relabeled as using a new subject-context request mask', async () => {
  const f = await fixture({ directCanvas: true })
  try {
    const runs = f.f.repository.list('run').length
    await assert.rejects(f.f.action('wallpaper-continue', { runId: f.old.id, operationId: 'old-mask-new-label', recompose: { imageVersionId: f.image.id, revision: 1, mode: 'protected-context-v2' } }), { code: 'constraint-conflict', stage: 'wallpaper-recompose' })
    assert.equal(f.f.repository.list('run').length, runs)
    assert.equal(f.startedImages, 0); assert.deepEqual(f.readHandles, [])
  } finally { await f.cleanup() }
})

for (const mode of ['saved', 'missing-file', 'unfinished'] as const) test(`a saved reconstruction checkpoint ${mode} retains its exact pixels and never restarts inference`, async () => {
  const f = await fixture()
  try {
    const runId = 'saved-enhancement-checkpoint-' + mode
    const nativeBytes = await sharp({ create: { width: 941, height: 1672, channels: 3, background: '#1933d1' } }).png().toBuffer()
    const enhancedBytes = await sharp({ create: { width: 1845, height: 3280, channels: 3, background: '#ce326e' } }).png().toBuffer()
    const nativeFile = (await f.f.files.importBytes(nativeBytes, 'image/png', undefined, 'rendered')).normalized
    const enhancedFile = (await f.f.files.importBytes(enhancedBytes, 'image/png', undefined, 'rendered')).normalized
    const native = imageVersionSchema.parse({ ...f.image, id: `wallpaper-seed-${contentDigest({ runId, imageId: f.image.id, revision: 1, digest: nativeFile.blob.digest }).slice(10)}`, versionKind: 'composition', parentImageVersionId: f.image.id, blob: nativeFile.blob, geometry: { ...f.image.geometry, width: 941, height: 1672, processorVersion: nativeFile.processorVersion } })
    const enhanced = imageVersionSchema.parse({ ...native, id: 'saved-enhanced-' + mode, blob: enhancedFile.blob, geometry: { ...native.geometry, width: 1845, height: 3280, processorVersion: enhancedFile.processorVersion } })
    const state = structuredClone(f.state), item = state.items[0]!, attempt = item.attempts[0]!
    item.status = 'rendering'; item.edits = 1
    delete attempt.outputId
    attempt.generatedImageId = native.id
    attempt.review = wallpaperReviewSchema.parse({ subject: 'A saved native review.', checks: Object.fromEntries(wallpaperReviewKeys.map(key => [key, { result: 'satisfied', reason: 'The saved native image passed this independent check.' }])), issues: [] })
    attempt.preResolutionReview = { nativeId: native.id, nativeDigest: native.blob.digest, previewId: f.state.items[0]!.attempts[0]!.outputId!, simulationId: attempt.simulationId! }
    attempt.backgroundResolution = { status: mode === 'unfinished' ? 'enhancing' : 'reviewing', reason: '', input: { width: 941, height: 1672, digest: 'sha256-v1:' + native.blob.digest }, originalId: native.id, ...(mode === 'unfinished' ? {} : { enhancedId: enhanced.id, output: { width: 1845, height: 3280 }, model: 'espcn-x3-luma', modelSha256: espcnWeightsDigest }) }
    const spec = specOf(f.old)
    const checkpoint = runSchema.parse({ ...f.old, id: runId, status: 'paused', spec: toJson({ ...spec, fixed: { ...spec.fixed, reviewOrder: 'generation-before-resolution-v1', finalReviewPolicy: 'final-output-v1' } }), data: toJson({ ...dataOf(f.old), checkpoint: { wallpaper: toJson(state) } }) })
    await f.f.repository.commit({ aggregateId: 'run:' + runId, expectedRevision: 0, operationId: runId, request: {}, records: [native, enhanced, checkpoint], state: { runId } })
    if (mode === 'missing-file') await unlink(join(f.f.files.root, enhanced.blob.storageRef))
    const reviewed: string[] = []
    const vision = f.f.providers.vision
    f.f.providers.vision = async config => {
      const provider = await vision(config), wallpaper = provider.wallpaper.bind(provider)
      type WallpaperArguments = Parameters<typeof wallpaper>
      function observeWallpaper<T>(...args: [...WallpaperArguments, schema: z.ZodType<T>]): Promise<T>
      function observeWallpaper(...args: WallpaperArguments): Promise<unknown>
      async function observeWallpaper(...args: [...WallpaperArguments, schema?: z.ZodType]): Promise<unknown> {
        const [input, operation, bounds, schema] = args
        if (operation === 'wallpaper-review') {
          const actual = input.images.find(image => image.role === 'actual-wallpaper'); assert.ok(actual)
          const delivered = f.f.domain.require('imageVersion', actual.imageVersionId)
          const pixel = await sharp(await f.f.files.read(delivered.blob)).extract({ left: 700, top: 1700, width: 1, height: 1 }).removeAlpha().raw().toBuffer()
          assert.deepEqual([...pixel], [206, 50, 110], 'Independent final review receives the saved enhanced pixels, not a resize of the blue native image')
          reviewed.push(delivered.id)
        }
        return schema ? wallpaper(input, operation, bounds, schema) : wallpaper(input, operation, bounds)
      }
      provider.wallpaper = observeWallpaper
      return provider
    }
    await f.f.action('wallpaper-control', { runId, command: 'resume' })
    await f.f.jobs.drain()
    const settled = f.f.domain.require('run', runId), saved = wallpaperStateSchema.parse(dataOf(settled).checkpoint.wallpaper).items[0]!, result = saved.attempts[0]!
    assert.deepEqual(specOf(settled), specOf(checkpoint), 'Resuming a saved checkpoint leaves its frozen configuration intact')
    assert.deepEqual(result.generation, f.handle)
    assert.equal(f.startedImages, 0); assert.deepEqual(f.readHandles, [])
    assert.deepEqual(f.f.domain.require('run', f.old.id), f.old)
    assert.deepEqual(f.f.domain.require('imageVersion', f.image.id), f.image)
    assert.deepEqual(f.f.domain.require('imageVersion', native.id), native)
    assert.deepEqual(f.f.domain.require('imageVersion', enhanced.id), enhanced)
    if (mode !== 'saved') {
      assert.equal(saved.status, 'technical-failed', saved.reason)
      assert.equal(saved.failedStep, 'rendering')
      assert.equal(result.outputId, undefined)
      assert.notEqual(result.backgroundResolution?.status, 'passed')
      assert.deepEqual(reviewed, [])
      assert.equal(f.f.repository.list('selection').filter(row => row.runId === runId).length, 0)
      return
    }
    assert.equal(saved.status, 'passed', saved.reason)
    assert.equal(result.backgroundResolution?.enhancedId, enhanced.id)
    assert.equal(result.backgroundResolution?.status, 'passed')
    assert.deepEqual(reviewed, [result.outputId])
    assert.equal(result.postResolutionReview?.imageVersionId, result.outputId)
    assert.equal(result.postResolutionReview?.review?.checks.background.result, 'satisfied')
    const output = f.f.domain.require('imageVersion', result.outputId!)
    assert.deepEqual([output.geometry.width, output.geometry.height], [1845, 3280])
    const outputPixels = await sharp(await f.f.files.read(output.blob)).removeAlpha().raw().toBuffer()
    const expectedPixels = await sharp(enhancedBytes).removeAlpha().raw().toBuffer()
    assert.ok(outputPixels.equals(expectedPixels), 'Recovery reuses the complete saved enhanced file without another inference')
    assert.equal(f.f.repository.list('selection').filter(row => row.runId === runId).length, 1)
  } finally { await f.cleanup() }
})

test('current recomposition resamples saved provider pixels without inference and still requires independent approval', async () => {
  const f = await fixture()
  try {
    const bytes = await sharp({ create: { width: 941, height: 1672, channels: 3, background: '#1946b1' } }).png().toBuffer()
    await f.setGenerated(bytes)
    const request = { runId: f.old.id, operationId: 'resize-saved-provider-canvas', recompose: { imageVersionId: f.image.id, revision: 1, mode: 'generated-canvas-v1', backgroundResolution: 'current' } }
    const receipt = z.object({ runId: z.string() }).parse(await f.f.action('wallpaper-continue', request))
    assert.deepEqual(await f.f.action('wallpaper-continue', request), receipt)
    await f.f.jobs.drain()
    const child = f.f.domain.require('run', receipt.runId), item = wallpaperStateSchema.parse(dataOf(child).checkpoint.wallpaper).items[0]!, attempt = item.attempts.at(-1)!
    assert.equal(item.status, 'passed', item.reason)
    assert.equal(attempt.backgroundResolution, undefined)
    assert.equal(attempt.clarity?.enhancedOutputId, undefined)
    assert.equal(item.edits, 2); assert.equal(f.startedImages, 0); assert.deepEqual(attempt.generation, f.handle)
    const output = f.f.domain.require('imageVersion', attempt.outputId!)
    assert.deepEqual([output.geometry.width, output.geometry.height], [1845, 3280])
    const actual = await sharp(await f.f.files.read(output.blob)).removeAlpha().raw().toBuffer()
    const resized = await sharp(bytes).resize(1845, 3280).removeAlpha().raw().toBuffer()
    assert.ok(actual.equals(resized), 'Only ordinary resampling changes the provider canvas dimensions')
    assert.deepEqual(f.operations, ['wallpaper-review'])
    assert.equal(f.f.repository.list('selection').filter(row => row.runId === child.id).length, 1)
    assert.deepEqual(f.f.domain.require('run', f.old.id), f.old)
    f.setReviewRejected()
    const rejected = z.object({ runId: z.string() }).parse(await f.f.action('wallpaper-continue', { runId: child.id, operationId: 'reject-resized-background', review: { outputId: output.id } }))
    await f.f.jobs.drain()
    const rejectedRun = f.f.domain.require('run', rejected.runId), rejectedItem = wallpaperStateSchema.parse(dataOf(rejectedRun).checkpoint.wallpaper).items[0]!
    assert.equal(rejectedItem.status, 'rejected')
    assert.equal(rejectedItem.attempts.at(-1)?.outputId, output.id)
    assert.equal(rejectedItem.attempts.at(-1)?.backgroundResolution, undefined)
    assert.equal(f.f.repository.list('selection').filter(row => row.runId === rejected.runId).length, 0)
    assert.equal(f.startedImages, 0); assert.equal(rejectedItem.edits, 2)
    assert.deepEqual(f.f.domain.require('run', child.id), child)
    assert.deepEqual(f.f.domain.require('run', f.old.id), f.old)
  } finally { await f.cleanup() }
})

for (const operation of ['replan', 'continue'] as const) test(`a two-image ${operation} retains truthful qualification for its already-passed sibling without another review`, async () => {
  const f = await fixture({ twoSources: true })
  try {
    const parent = z.object({ runId: z.string() }).parse(await f.f.action('wallpaper-continue', { runId: f.old.id, operationId: 'two-image-parent', review: { outputId: f.state.items[0]!.attempts[0]!.outputId! } }))
    await f.f.jobs.drain()
    const prior = f.f.domain.require('run', parent.runId), saved = wallpaperStateSchema.parse(dataOf(prior).checkpoint.wallpaper), kept = saved.items.find(item => item.status === 'passed')!, target = saved.items.find(item => item.status === 'technical-failed')!
    assert.ok(kept); assert.ok(target)
    const priorSelection = f.f.repository.list('selection').find(row => row.runId === prior.id && row.imageVersionId === kept.attempts.at(-1)!.outputId)!
    const priorAssessment = f.f.domain.require('assessment', priorSelection.assessmentId)
    {
      const previousCalls = f.operations.length, previousReads = f.readHandles.length
      const started = z.object({ runId: z.string() }).parse(operation === 'replan'
        ? await f.f.action('wallpaper-plan-update', { runId: prior.id, imageVersionId: target.imageVersionId, operationId: 'two-image-replan', plan: toJson(target.attempts.at(-1)!.plan) })
        : await f.f.action('wallpaper-continue', { runId: prior.id, operationId: 'two-image-continue' }))
      await f.f.jobs.drain()
      const child = f.f.domain.require('run', started.runId), childState = wallpaperStateSchema.parse(dataOf(child).checkpoint.wallpaper), selections = f.f.repository.list('selection').filter(row => row.runId === child.id)
      assert.equal(childState.items.filter(item => item.status === 'passed').length, 2)
      assert.equal(selections.length, 2, 'both passed outputs need qualification owned by the child')
      const copied = f.f.domain.require('assessment', selections.find(row => row.imageVersionId === kept.attempts.at(-1)!.outputId)!.assessmentId)
      assert.equal(copied.runId, child.id); assert.equal(copied.reviewBundleId, priorAssessment.reviewBundleId)
      assert.deepEqual(z.object({ reusedQualification: z.object({ runId: z.string(), assessmentId: z.string(), selectionId: z.string() }) }).parse(copied.data).reusedQualification, { runId: prior.id, assessmentId: priorAssessment.id, selectionId: priorSelection.id })
      const report = wallpaperViewSchema.parse(await f.f.action('wallpaper-read', { sourceRunId: f.state.sourceRunId, runId: child.id, limit: 2 }))
      assert.equal(report.state.items.filter(item => item.status === 'passed').length, 2)
      assert.equal(specOf(child).input.continuationOf, prior.id)
      assert.equal(specOf(child).input.continuationKind, operation)
      const keptOutput = report.state.items.find(item => item.imageVersionId === kept.imageVersionId)!, currentOutput = report.state.items.find(item => item.imageVersionId === target.imageVersionId)!
      assert.equal(keptOutput.attempts.at(-1)?.outputId, kept.attempts.at(-1)?.outputId)
      assert.equal(keptOutput.edits, kept.edits)
      const currentSelection = selections.find(row => row.imageVersionId === currentOutput.attempts.at(-1)?.outputId)!
      const currentAssessment = f.f.domain.require('assessment', currentSelection.assessmentId)
      assert.equal(z.object({ reusedQualification: z.unknown().optional() }).parse(currentAssessment.data).reusedQualification, undefined)
      for (const output of [keptOutput, currentOutput]) assert.ok(report.resources[output.attempts.at(-1)!.outputId!])
      const expected = JSON.parse(await readFile(new URL('./fixtures/wallpaper-continuation-receipt.expected.json', import.meta.url), 'utf8'))
      const evidence = selections.map(row => z.object({ reusedQualification: z.unknown().optional() }).parse(f.f.domain.require('assessment', row.assessmentId).data))
      assert.deepEqual({ kind: specOf(child).input.continuationKind, inheritedOutputs: evidence.filter(row => row.reusedQualification !== undefined).length, currentRunReviewedOutputs: evidence.filter(row => row.reusedQualification === undefined).length, inheritedCumulativeImageEdits: keptOutput.edits, newGenerations: f.startedImages }, expected[operation])
      assert.deepEqual(f.operations.slice(previousCalls), operation === 'replan' ? ['wallpaper-plan', 'wallpaper-review'] : ['wallpaper-review'], 'Only the selected image is planned and reviewed; its accepted sibling reuses saved qualification')
      assert.equal(f.readHandles.length, previousReads); assert.equal(f.startedImages, 0)
      assert.deepEqual(f.f.domain.require('run', prior.id), prior)
      assert.deepEqual(f.f.domain.require('assessment', priorAssessment.id), priorAssessment)
    }
    for (const failure of ['missing-selection', 'rejected-review', 'wrong-pixels', 'legacy-settings', 'different-settings'] as const) {
      const id = `invalid-parent-${failure}`, retained = structuredClone(kept), records: CuratorRecord[] = []
      let outputId = retained.attempts.at(-1)!.outputId!
      if (failure === 'rejected-review') retained.attempts.at(-1)!.review!.checks.clock.result = 'violated'
      if (failure === 'wrong-pixels') {
        const actual = f.f.domain.require('imageVersion', outputId), different = imageVersionSchema.parse({ ...actual, id: `invalid-output-${failure}`, blob: f.image.blob })
        records.push(different); retained.attempts.at(-1)!.outputId = different.id; outputId = different.id
      }
      const invalidState = wallpaperStateSchema.parse({ ...saved, items: [retained] }), originalSpec = specOf(prior)
      const invalidParent = runSchema.parse({ ...prior, id, createdAt: new Date().toISOString(), spec: toJson({ ...originalSpec, input: { ...originalSpec.input, operationId: id, imageVersionIds: [retained.imageVersionId], targetCount: 1 }, fixed: { ...originalSpec.fixed, initialWallpaperState: toJson(invalidState) } }), data: toJson({ ...dataOf(prior), requestIds: [], checkpoint: { wallpaper: toJson(invalidState) } }) })
      records.push(invalidParent)
      if (failure !== 'missing-selection') {
        const evidence = z.object({ settings: z.record(z.string(), z.json()) }).passthrough().parse(priorAssessment.data)
        if (failure === 'legacy-settings') delete evidence.settings.backgroundTransitionPixels
        if (failure === 'different-settings') evidence.settings.backgroundTransitionPixels = 0
        const assessment = assessmentSchema.parse({ ...priorAssessment, id: `invalid-assessment-${failure}`, runId: id, imageVersionId: outputId, data: toJson(evidence) })
        records.push(assessment, selectionSchema.parse({ ...priorSelection, id: `invalid-selection-${failure}`, runId: id, imageVersionId: outputId, assessmentId: assessment.id }))
      }
      await f.f.repository.commit({ aggregateId: id, expectedRevision: 0, operationId: `seed-${id}`, request: {}, records, state: {} })
      const calls = f.operations.length, reads = f.readHandles.length
      const started = z.object({ runId: z.string() }).parse(await f.f.action('wallpaper-continue', { runId: id, operationId: `continue-${failure}` }))
      await f.f.jobs.drain()
      const child = f.f.domain.require('run', started.runId), item = wallpaperStateSchema.parse(dataOf(child).checkpoint.wallpaper).items[0]!
      const childSelections = f.f.repository.list('selection').filter(row => row.runId === child.id)
      if (failure === 'legacy-settings') {
        assert.equal(item.status, 'passed'); assert.equal(childSelections.length, 1)
        const copied = f.f.domain.require('assessment', childSelections[0]!.assessmentId), original = f.f.domain.require('assessment', `invalid-assessment-${failure}`)
        const oldSettings = z.object({ settings: z.record(z.string(), z.json()) }).parse(original.data).settings
        const copiedSettings = z.object({ settings: z.record(z.string(), z.json()) }).parse(copied.data).settings
        assert.equal(wallpaperSettingsSchema.parse(oldSettings).backgroundTransitionPixels, 192)
        assert.equal(Object.hasOwn(oldSettings, 'backgroundTransitionPixels'), false)
        assert.deepEqual(copiedSettings, oldSettings, 'default normalization must not alter copied review evidence')
      } else {
        assert.equal(item.status, 'technical-failed', failure); assert.equal(item.failedStep, 'reviewing', failure)
        assert.equal(childSelections.length, 0, failure)
      }
      assert.equal(dataOf(child).requestIds.length, 0, failure)
      assert.equal(f.operations.length, calls); assert.equal(f.readHandles.length, reads); assert.equal(f.startedImages, 0)
      assert.deepEqual(f.f.domain.require('run', id), invalidParent)
    }
  } finally { await f.cleanup() }
})
test('saved-output review retains the authorized task source Session without opening other Session images', async () => {
  const f = await fixture({ sessionSource: true })
  try {
    assert.throws(() => f.f.domain.authorizedImage(f.image.id, { kind: 'human', id: 'profile-owner', profileId: f.f.profileId }), /another Session/)
    const outputId = f.state.items[0]!.attempts[0]!.outputId!
    const receipt = z.object({ runId: z.string() }).parse(await f.f.action('wallpaper-continue', { runId: f.old.id, operationId: 'review-session-output', review: { outputId } }))
    await f.f.jobs.drain()
    const child = f.f.domain.require('run', receipt.runId), item = wallpaperStateSchema.parse(dataOf(child).checkpoint.wallpaper).items[0]!
    assert.equal(item.status, 'passed', item.reason)
    assert.equal(specOf(child).fixed.sourceSessionId, 'source-session')
    assert.deepEqual(f.f.domain.require('run', f.old.id), f.old)
    assert.deepEqual(f.operations, ['wallpaper-review']); assert.equal(f.startedImages, 0)
    assert.throws(() => f.f.domain.authorizedImage(f.image.id, { kind: 'human', id: 'other-owner', profileId: f.f.profileId, sessionId: 'another-session' }), /another Session/)
  } finally { await f.cleanup() }
})

test('a saved direct output with validated subject truncation cannot become a qualified wallpaper', async () => {
  const f = await fixture({ weightedPolicy: true })
  try {
    f.setSourceExtent('cut-off')
    const outputId = f.state.items[0]!.attempts[0]!.outputId!
    const receipt = z.object({ runId: z.string() }).parse(await f.f.action('wallpaper-continue', { runId: f.old.id, operationId: 'reject-incomplete-response', review: { outputId } }))
    await f.f.jobs.drain()
    const child = f.f.domain.require('run', receipt.runId), item = wallpaperStateSchema.parse(dataOf(child).checkpoint.wallpaper).items[0]!
    assert.equal(item.status, 'rejected', item.reason)
    assert.ok(item.attempts.at(-1)!.review && 'subjectIntegrity' in item.attempts.at(-1)!.review!)
    assert.equal(dataOf(child).counts.finalPassed, 0)
    const result = wallpaperViewSchema.parse(await f.f.action('wallpaper-read', { sourceRunId: f.state.sourceRunId, runId: child.id }))
    assert.equal(result.state.items[0]?.attempts.at(-1)?.outputId, outputId)
    assert.equal(result.state.items[0]?.status, 'rejected')
    assert.ok(result.resources[outputId])
    assert.equal(f.f.repository.list('selection').filter(row => row.runId === child.id).length, 0)
    assert.equal(f.startedImages, 0); assert.deepEqual(f.readHandles, []); assert.deepEqual(f.f.domain.require('run', f.old.id), f.old)
  } finally { await f.cleanup() }
})
test('historical workflow reads pin the requested task and expose source-image routes without rewriting history', async () => {
  const f = await fixture()
  try {
    const outputId = f.state.items[0]!.attempts[0]!.outputId!
    const receipt = z.object({ runId: z.string() }).parse(await f.f.action('wallpaper-continue', { runId: f.old.id, operationId: 'historical-route', review: { outputId } }))
    await f.f.jobs.drain()
    const latest = wallpaperViewSchema.parse(await f.f.action('wallpaper-read', { sourceRunId: f.state.sourceRunId, runId: receipt.runId, offset: 0, limit: 1 }))
    const pinned = wallpaperViewSchema.parse(await f.f.action('wallpaper-read', { sourceRunId: f.state.sourceRunId, runId: f.old.id, offset: 0, limit: 1 }))
    assert.equal(latest.runId, receipt.runId); assert.equal(pinned.runId, f.old.id)
    assert.deepEqual(pinned.state.items, f.state.items)
    assert.equal(latest.sourceRunId, f.state.sourceRunId); assert.equal(latest.state.items[0]?.imageVersionId, f.image.id)
    assert.ok(latest.sourceImages[f.image.id])
    await assert.rejects(f.f.action('wallpaper-read', { sourceRunId: f.state.sourceRunId, runId: f.state.sourceRunId, offset: 0, limit: 1 }), /does not belong/)
    assert.deepEqual(f.f.domain.require('run', f.old.id), f.old); assert.deepEqual(f.operations, ['wallpaper-review']); assert.equal(f.startedImages, 0)
  } finally { await f.cleanup() }
})

for (const receiptState of ['failed', 'outcome-unknown', 'succeeded', 'cancelled'] as const) test('single-image recovery checks a ' + receiptState + ' receipt before creating any new edit', async () => {
  const f = await fixture({ twoSources: true })
  try {
    const llm = f.f.host.llm!, successful = await llm.getImageGeneration(f.handle), state = structuredClone(f.state), item = state.items[0]!
    const spec = specOf(f.old), unsent = receiptState === 'cancelled', unknown = receiptState === 'outcome-unknown'
    item.edits = unsent ? 2 : 1
    item.status = 'technical-failed'; item.failedStep = 'rendering'
    item.errorCode = unsent ? 'interrupted-before-send' : unknown ? 'interrupted-after-send' : 'image-operation-failed'
    item.reason = item.errorCode
    const attempt = { ...item.attempts[0]!, revision: unsent ? 2 : 1 }
    delete attempt.outputId; delete attempt.review; delete attempt.simulationId
    if (unsent) {
      item.attempts[0]!.generation = { ...f.handle, id: 'first-sent-operation', taskId: 'first-sent-task' }
      item.attempts[0]!.generationOperation = 'first-sent-operation'
      item.attempts.push(attempt)
    } else item.attempts[0] = attempt
    if (unknown) state.items[1]!.status = 'cancelled'; // The unknown receipt alone offers no batch continuation.
    const parent = runSchema.parse({ ...f.old, id: 'single-image-failed-parent', createdAt: new Date().toISOString(),
      ...(unsent ? { spec: toJson({ ...spec, config: { ...spec.config, limits: { ...spec.config.limits, maxRetryAttempts: 1 } }, fixed: { ...spec.fixed, wallpaper: { ...wallpaperSettingsSchema.parse(spec.fixed.wallpaper), maxReworks: 1 } } }) } : {}),
      data: { ...dataOf(f.old), checkpoint: { wallpaper: toJson(state) } } })
    await f.f.repository.commit({ aggregateId: 'single-image-failed-seed', expectedRevision: 0, operationId: 'single-image-failed-seed', request: {}, records: [parent], state: {} })
    let starts = 0, queries = 0
    const nextHandle = { ...f.handle, id: brandString<import('@deepseek-ai/dsh-llm').ImageGenerationId>('new-operation'), taskId: brandString<import('@deepseek-ai/dsh-llm').ImageGenerationTaskId>('new-task') }
    llm.getImageGeneration = async handle => {
      queries++
      if (handle.id === f.handle.id) return { ...successful, state: receiptState, images: receiptState === 'succeeded' ? successful.images : [],
        ...(receiptState === 'succeeded' ? { error: { code: 'image-partial-result', message: 'A saved image is available.' } } : unsent ? { error: { code: 'interrupted-before-send', message: 'The reserved request was never sent.' } } : {}) }
      if (handle.taskId === undefined) throw Object.assign(new Error('Known absent operation'), { code: 'IMAGE_GENERATION_NOT_FOUND' })
      return { ...successful, ...nextHandle }
    }
    llm.startImageGeneration = async input => { assert(queries > 0); starts++; nextHandle.id = input.id!; return { ...successful, ...nextHandle } }
    await assert.rejects(f.f.action('wallpaper-continue', { runId: parent.id, operationId: 'old-version', retryImage: { imageVersionId: item.imageVersionId, revision: 99, step: 'rendering' } }), { code: 'constraint-conflict' })
    const view = wallpaperViewSchema.parse(await f.f.action('wallpaper-read', { sourceRunId: state.sourceRunId, offset: 0, limit: 1 }))
    if (unsent) {
      assert.equal(wallpaperGenerationCount(view.state.items[0]!), 1)
      assert.deepEqual(wallpaperRecovery(view, view.state.items[0], view.state.items[0]?.attempts.at(-1)), { kind: 'retry', step: 'rendering' })
      assert.deepEqual(wallpaperRecovery({ ...view, generationRetryLimit: 0 }, view.state.items[0], view.state.items[0]?.attempts.at(-1)), { kind: 'none' })
    }
    if (unknown) {
      assert.equal(wallpaperBatchCanContinue(view), false)
      assert.deepEqual(wallpaperRecovery(view, view.state.items[0], view.state.items[0]?.attempts.at(-1)), { kind: 'none' })
      assert.deepEqual(await f.f.action('wallpaper-continue', { runId: parent.id, operationId: 'skip-unknown-batch' }), { runId: parent.id })
    }
    const args = { runId: parent.id, operationId: 'single-image-retry', retryImage: { imageVersionId: item.imageVersionId, revision: attempt.revision, step: 'rendering' } }
    if (unknown) {
      assert.deepEqual(await f.f.action('wallpaper-continue', args), { runId: parent.id, receiptState: 'outcome-unknown' })
      assert.equal(starts, 0)
      assert.deepEqual(f.f.domain.require('run', parent.id), parent)
      return
    }
    const receipt = z.object({ runId: z.string() }).parse(await f.f.action('wallpaper-continue', args))
    assert.deepEqual(await f.f.action('wallpaper-continue', args), receipt)
    await f.f.jobs.drain()
    const after = wallpaperStateSchema.parse(dataOf(f.f.domain.require('run', receipt.runId)).checkpoint.wallpaper)
    assert.equal(starts, receiptState === 'succeeded' ? 0 : 1)
    assert.equal(after.items[0]!.edits, receiptState === 'succeeded' ? 1 : 2)
    assert.equal(after.items[0]!.attempts.length, unsent ? 3 : receiptState === 'failed' ? 2 : 1)
    assert.deepEqual(after.items[1], state.items[1]); assert.deepEqual(f.f.domain.require('run', parent.id), parent)
    if (receiptState === 'succeeded') {
      assert.equal(after.items[0]!.attempts[0]?.generationAdvisory?.code, 'image-partial-result')
      assert.ok(after.items[0]!.attempts[0]?.outputId)
      assert.equal(after.items[0]!.errorCode, undefined)
    }
    if (unsent) {
      assert.equal(after.items[0]!.attempts[1]?.generationFailure?.code, 'interrupted-before-send')
      assert.equal(after.items[0]!.attempts[1]?.editReserved, false)
      assert.equal(wallpaperGenerationCount(after.items[0]!), 2)
      assert.equal(wallpaperReworkCount(after.items[0]!), 1)
    }
  } finally { await f.cleanup() }
})
