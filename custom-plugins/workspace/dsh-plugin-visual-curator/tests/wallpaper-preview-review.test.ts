/** Review applies saved preview geometry and binds critical findings to actual-image crops. */
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import sharp from 'sharp'
import { z } from 'zod'
import type { VisionImage, VisionInput } from '../src/media/vision.ts'
import { saveExactWallpaperCrop } from '../src/host/crop-test.ts'
import { DirectCropTasks } from '../src/host/direct-crop.ts'
import { importedRecords } from '../src/host/imports.ts'
import type { CropTestSessions } from '../src/host/native-crop-test-session.ts'
import { RunEngine, dataOf, executionSchema, specOf, toJson } from '../src/host/runtime.ts'
import { reviewWallpaperPreview } from '../src/host/wallpaper-preview-review.ts'
import { WallpaperWorkflows } from '../src/host/wallpaper-workflow.ts'
import { contentDigest } from '../src/domain/repository.ts'
import { CuratorError } from '../src/shared/errors.ts'
import { imageVersionSchema, assessmentSchema } from '../src/shared/model.ts'
import { wallpaperPlanSchema, wallpaperSettingsSchema, wallpaperStateSchema, wallpaperItemSchema } from '../src/shared/wallpaper.ts'
import { serviceFixture } from './helpers/service-fixture.ts'

const settings = wallpaperSettingsSchema.parse({})
const original: VisionImage = { imageVersionId: 'original', role: 'wallpaper-original', mime: 'image/png', digest: 'original-pixels', bytes: new Uint8Array(1) }
const candidate: VisionImage = { imageVersionId: 'candidate', role: 'actual-wallpaper', mime: 'image/png', digest: 'candidate-pixels', bytes: new Uint8Array(1) }
const ok = { status: 'pass', reason: 'Verified against the original.' }
const dog = {
  entityId: 'shiba', name: 'Black Shiba', kind: 'animal',
  position: { status: 'located', rect: { x: 0.164, y: 0.43, width: 0.7, height: 0.26 } },
  preservation: ok, parts: [
    { kind: 'tail', name: 'Curled tail', status: 'intact', reason: 'Original tuft remains visible.', rect: { x: 0.68, y: 0.43, width: 0.13, height: 0.12 } },
    { kind: 'paws', name: 'Four paws', status: 'intact', reason: 'Original paw shapes remain visible.', rect: { x: 0.22, y: 0.59, width: 0.62, height: 0.1 } },
  ],
}
const edges = ['left', 'right', 'top', 'bottom']
const clearStrips = edges.map(edge => ({ cropImageVersionId: `candidate-${edge}`, edge, status: 'clear', reason: 'Only background in the exterior strip.' }))

function audit(subject: unknown, strips: readonly unknown[], seam: unknown = ok) {
  const ask = async <T,>(input: VisionInput, output: z.ZodType<T> | ((prepared: VisionInput) => z.ZodType<T>)): Promise<T> => {
    assert.deepEqual(input.images.map(image => image.imageVersionId), ['original', 'candidate'])
    const views = input.detailRegions?.map((detail, index) => ({ imageVersionId: `candidate-${edges[index]}`, sourceImageVersionId: candidate.imageVersionId, sourceRect: detail.rect }))
    assert.equal(views?.length, 4)
    assert.equal(views?.[1]?.sourceRect.height, 1)
    const schema = typeof output === 'function' ? output({ ...input, usage: { imageRepresentations: views } }) : output
    return schema.parse({ sourceImageVersionId: original.imageVersionId, outputImageVersionId: candidate.imageVersionId, sourceContent: 'subjects',
      subjects: [subject], strips, seam, quality: ok })
  }
  return reviewWallpaperPreview({ original, candidate, settings, kind: 'expansion', requestId: 'test', signal: new AbortController().signal, ask })
}

test('an exterior rear-paw observation overrides 97%-passing whole-subject safety and clean seams', async () => {
  const exterior = clearStrips.map(row => row.edge === 'right' ? { ...row, status: 'protected-part', name: 'Right rear paw', point: { x: 0.14, y: 0.68 }, reason: 'The actual white toes cross the line.' } : row)
  const review = await audit(dog, exterior)
  assert.equal(review.verdict, 'reject')
  assert.ok(review.checks.some(check => check.kind === 'subject' && check.status === 'pass' && check.coverage && check.coverage >= 0.97))
  assert.ok(review.checks.some(check => check.name === 'Right rear paw' && check.status === 'fail'))
  assert.ok(review.checks.some(check => check.kind === 'seam' && check.status === 'pass'))
  const inside = { ...dog, position: { status: 'located', rect: { ...dog.position.rect, width: 0.67 } } }
  assert.equal((await audit(inside, clearStrips)).verdict, 'pass')
})

test('requires complete automobile safety and an independently localized seam or unknown verdict', async () => {
  const car = { ...dog, entityId: 'car', name: 'Car', kind: 'automobile',
    parts: dog.parts.map((part, index) => ({ ...part, kind: index ? 'rear-bumper' : 'front-bumper' })),
  }
  assert.equal((await audit(car, clearStrips)).verdict, 'reject')
  const uncertain = clearStrips.map(row => row.edge === 'right' ? { ...row, status: 'unknown' } : row)
  const inside = { ...dog, position: { status: 'located', rect: { ...dog.position.rect, width: 0.67 } } }
  assert.equal((await audit(inside, uncertain)).verdict, 'needs-review')
  assert.equal((await audit(inside, clearStrips, { status: 'fail', reason: 'Visible texture discontinuity.', rect: { x: 0.75, y: 0.15, width: 0.06, height: 0.25 } })).verdict, 'reject')
  await assert.rejects(audit(inside, clearStrips.map(row => row.edge === 'right' ? { ...row, cropImageVersionId: 'old-preview-right' } : row)), /Return the attached image ID/)
})

test('completed preparation admits only saved crop and expansion previews to quality review', async t => {
  const f = await serviceFixture()
  await f.service.initialize()
  const engine = new RunEngine(f.repository, f.jobs)
  t.after(async () => { await engine.dispose(); await f.cleanup() })
  const signal = new AbortController().signal, config = f.service.config
  const model = { workspaceId: 'workspace', workspacePath: f.root, provider: 'fixture', model: 'fixture' }
  const skill = { id: 'fixture', content: 'Prepare stored preview pixels.' }
  const pairs: Array<[string, string]> = []
  const unused = (): never => { throw new Error('Unexpected native Session operation') }
  const native: CropTestSessions = {
    options: unused, preflight: async () => model, ensure: async () => {}, submit: unused,
    nextRequestId: async (_binding, id) => id, reconcile: unused, cancel: unused,
    async ask(_binding, _id, prompt) {
      const { input } = z.object({ input: z.object({ images: z.array(z.object({ imageVersionId: z.string() })).min(6) }) }).parse(JSON.parse(prompt.slice(prompt.lastIndexOf('\n') + 1)))
      const [source, preview, ...clips] = input.images
      assert.ok(source && preview)
      pairs.push([source.imageVersionId, preview.imageVersionId])
      return { turn: pairs.length, text: JSON.stringify({ sourceImageVersionId: source.imageVersionId, outputImageVersionId: preview.imageVersionId,
        sourceContent: 'background-only', subjects: [], strips: clips.map((clip, index) => ({ edge: edges[index], cropImageVersionId: clip.imageVersionId, status: 'clear', reason: 'Clear strip.' })), seam: ok, quality: ok }) }
    },
  }
  const wallpaper = new WallpaperWorkflows({ domain: f.domain, files: f.files, engine, config: () => config, cropTestSessions: () => native,
    vision: f.providers.vision, source: f.providers.source, media: f.providers.media, skill: () => skill })
  const direct = new DirectCropTasks({ domain: f.domain, files: f.files, engine, wallpaper, stop: async (run, actor) => { await engine.control(run.id, 'cancel', actor) }, config: () => config, cropTestSessions: () => native })
  const sources = await Promise.all(['#42526c', '#45564c', '#735640'].map(async background => {
    const bytes = await sharp({ create: { width: 200, height: 360, channels: 3, background } }).png().toBuffer()
    const stored = await f.files.importBytes(bytes, 'image/png', signal)
    const record = importedRecords(f.profileId, f.actor, stored, { kind: 'local-import', description: 'Preview review fixture' })
    return { ...record, bytes: await f.files.read(record.image.blob, signal) }
  }))
  const [cropSource, expansionSource, waitingSource] = sources
  assert.ok(cropSource && expansionSource && waitingSource)
  const rect = { left: 10, top: 20, width: 180, height: 320 }
  const crop = await saveExactWallpaperCrop(f.domain, f.files, cropSource.image, cropSource.bytes, rect, signal)
  const canvas = await sharp({ create: { width: settings.width, height: settings.height, channels: 3, background: '#45564c' } }).png().toBuffer()
  const generated = await f.files.importBytes(canvas, 'image/png', signal)
  const expansion = imageVersionSchema.parse({ ...expansionSource.image, id: randomUUID(), versionKind: 'composition', parentImageVersionId: expansionSource.image.id,
    blob: generated.normalized.blob, geometry: { ...expansionSource.image.geometry, width: settings.width, height: settings.height } })
  const plan = wallpaperPlanSchema.parse({ version: 1, imageVersionId: expansionSource.image.id, mode: 'single', subject: 'Fixture subject', evidence: 'Saved subject evidence.',
    priorities: [], anchors: [], truncations: [], uncertainties: [], regions: [], placement: { scale: 8, left: 100, top: 200 }, reason: 'Original positioned before expansion.' })
  const [cropItem, expansionItem, waitingItem] = sources.map(({ image, asset }) => ({ imageVersionId: image.id, originalId: image.id, familyId: asset.familyId, edits: 0, attempts: [],
    preparation: { version: 'wallpaper-preparation-v1', revision: 1, sourceImageVersionId: image.id, sourceDigest: image.blob.digest, originalEdges: [], cropChecks: [], receipts: [] } }))
  assert.ok(cropItem && expansionItem && waitingItem)
  const sourceRunId = engine.operationRunId('fixture-completed-preparation', f.actor)
  const state = wallpaperStateSchema.parse({ version: 2, sourceRunId, skillVersion: skill.id, budgetStopped: false, items: [
    { ...cropItem, status: 'crop-ready', preparation: { ...cropItem.preparation, phase: 'crop-ready', previewId: crop.id, crop: rect } },
    { ...expansionItem, status: 'expansion-ready', attempts: [{ revision: 1, checks: [], needsOutpaint: true, plan, expansionPreview: { imageVersionId: expansion.id, kind: 'expansion' } }], preparation: { ...expansionItem.preparation, phase: 'expansion-ready', previewId: expansion.id, historicalPreview: { runId: 'historical-run', imageVersionId: 'historical-output' } } },
    { ...waitingItem, status: 'needs-review', preparation: { ...waitingItem.preparation, phase: 'waiting-generation' } },
  ] })
  const spec = { kind: 'crop', config, input: { workflow: 'wallpaper-direct-v1', sourceRunId, imageVersionIds: state.items.map(row => row.imageVersionId) },
    fixed: { wallpaper: toJson(settings), skill, wallpaperPreparation: { ...model, sessionId: randomUUID(), cropSessionId: randomUUID(), expansionSessionId: randomUUID(), title: 'Preparation' } } }
  await engine.create(executionSchema.parse({ ...spec, specDigest: contentDigest(spec) }), f.actor, async ctx => {
    await ctx.save('cropping', { checkpoint: { wallpaper: toJson(state) } }, [...sources.flatMap(record => record.records), crop, expansion])
    return 'target-met'
  }, 'fixture-completed-preparation')
  await f.jobs.drain()
  const request = { operationId: 'fixture-review-ready-previews', sources: [{ runId: sourceRunId }] }
  const review = await direct.startPreviewReview(request, f.actor, signal)
  await f.jobs.drain()
  const run = engine.get(review.runId, f.actor)
  const admitted = wallpaperStateSchema.parse(specOf(run).fixed.initialWallpaperState)
  assert.deepEqual(admitted.items[0]?.previewReview, { sourceRunId, candidateId: crop.id, kind: 'crop', sourceCrop: { x: 10, y: 20, width: 180, height: 320 } })
  assert.deepEqual(admitted.items[1]?.previewReview, { sourceRunId, candidateId: expansion.id, kind: 'expansion', plan, placedSource: { left: 100, top: 200, width: 1600, height: 2880 } })
  assert.deepEqual(pairs, [[cropSource.image.id, crop.id], [expansionSource.image.id, expansion.id]])
  const reviewed = wallpaperStateSchema.parse(dataOf(run).checkpoint.wallpaper)
  assert.deepEqual(reviewed.items.map(row => row.status), ['passed', 'passed'])
  assert.deepEqual(await direct.startPreviewReview(request, f.actor, signal), review)
  await assert.rejects(direct.startPreviewReview({ operationId: 'fixture-review-waiting-generation', sources: [{ runId: sourceRunId, imageVersionId: waitingSource.image.id }] }, f.actor, signal),
    (error: unknown) => error instanceof CuratorError && error.code === 'reference-unavailable')
})

test('explicit completion retains a real saved candidate, resolves omitted processing settings, and rejects unconfirmed source evidence', async t => {
  const recorded = z.object({ settings: wallpaperSettingsSchema, item: wallpaperItemSchema }).parse(JSON.parse(await readFile(new URL('./fixtures/wallpaper-confirmed-preview-recorded.json', import.meta.url), 'utf8')))
  const f = await serviceFixture()
  await f.service.initialize()
  const engine = new RunEngine(f.repository, f.jobs), signal = new AbortController().signal
  t.after(async () => { await engine.dispose(); await f.cleanup() })
  assert.equal(f.service.config.wallpaper.backgroundResolution, undefined)
  const stored = await f.files.importBytes(f.http.image, 'image/png', signal)
  const source = importedRecords(f.profileId, f.actor, stored, { kind: 'local-import', description: 'Completion admission fixture' })
  const preview = imageVersionSchema.parse({ ...source.image, id: randomUUID(), versionKind: 'composition', parentImageVersionId: source.image.id })
  const item = structuredClone(recorded.item), attempt = item.attempts.at(-1)
  assert.ok(attempt)
  item.imageVersionId = source.image.id; item.originalId = source.image.id; item.familyId = source.asset.familyId
  attempt.plan.imageVersionId = source.image.id
  attempt.expansionPreview = { kind: 'expansion', imageVersionId: preview.id }
  const parentId = engine.operationRunId('recorded-preview-parent', f.actor)
  const state = wallpaperStateSchema.parse({ version: 2, sourceRunId: parentId, skillVersion: 'recorded-preview', items: [item], budgetStopped: false })
  const spec = { kind: 'crop', config: f.service.config, input: { workflow: 'wallpaper-direct-v1', sourceRunId: parentId, imageVersionIds: [item.imageVersionId] }, fixed: {
    expansionTest: true, wallpaper: toJson(recorded.settings), skill: { id: 'fixture', content: 'Saved preview fixture' },
    directCrop: { version: 'direct-crop-v1', name: 'Recorded preview', origin: 'local', inputDigest: 'fixture' } } }
  await engine.create(executionSchema.parse({ ...spec, specDigest: contentDigest(spec) }), f.actor, async ctx => {
    await ctx.save('cropping', { checkpoint: { wallpaper: toJson(state) } }, [...source.records, preview])
    return 'target-met'
  }, 'recorded-preview-parent')
  await f.jobs.drain()
  const skill = { id: 'fixture', content: 'Admission only' }
  const wallpaper = new WallpaperWorkflows({ domain: f.domain, files: f.files, engine, config: () => f.service.config,
    vision: f.providers.vision, source: f.providers.source, media: f.providers.media, skill: () => skill })
  wallpaper.worker = () => async () => 'target-met'
  const direct = new DirectCropTasks({ domain: f.domain, files: f.files, engine, wallpaper, stop: async (run, actor) => { await engine.control(run.id, 'cancel', actor) }, config: () => f.service.config })
  const request = { operationId: 'recorded-preview-completion', complete: true, sources: [{ runId: parentId }] }
  const result = await direct.startPreviewReview(request, f.actor, signal)
  await f.jobs.drain()
  const admitted = specOf(engine.get(result.runId, f.actor))
  const next = wallpaperStateSchema.parse(admitted.fixed.initialWallpaperState).items[0]
  const settings = wallpaperSettingsSchema.parse(admitted.fixed.wallpaper)
  const assessment = assessmentSchema.parse({ schemaVersion: 1, profileId: f.profileId, createdAt: new Date().toISOString(), id: randomUUID(), kind: 'assessment',
    imageVersionId: preview.id, runId: result.runId, stage: 'final', directPolicy: admitted.fixed.directPolicy, recipeId: 'wallpaper-review-source-v1', reviewBundleId: 'completed-preview',
    technicalStatus: 'completed', verdict: 'pass', ruleResults: [], cropPotential: 'direct', preferenceScores: {}, data: {} })
  assert.equal(assessment.directPolicy?.promptDigest, contentDigest(admitted.fixed.prompts))
  assert.deepEqual({ previewCompletion: admitted.fixed.previewCompletion, originalPreviewUnchanged: contentDigest(wallpaperStateSchema.parse(dataOf(engine.get(parentId, f.actor)).checkpoint.wallpaper)) === contentDigest(state),
    sameNativeCandidate: next?.attempts.at(-1)?.generatedImageId === attempt.generatedImageId, sameImageReceipt: contentDigest(next?.attempts.at(-1)?.generation) === contentDigest(attempt.generation),
    sameSourcePlan: contentDigest(next?.attempts.at(-1)?.plan) === contentDigest(attempt.plan), sameSpentEdits: next?.edits === item.edits,
    backgroundResolutionEnabled: settings.backgroundResolution !== undefined, decisionsEnabled: settings.decision?.enabled,
    noNewEditAllowance: settings.maxEditsPerImage === item.edits, noPreviewStopFlag: admitted.fixed.expansionTest === undefined },
  JSON.parse(await readFile(new URL('./fixtures/wallpaper-preview-completion.expected.json', import.meta.url), 'utf8')))
  assert.deepEqual(await direct.startPreviewReview(request, f.actor, signal), result)
  const legacyId = engine.operationRunId('completion-before-policy-fix', f.actor), legacyFixed = structuredClone(admitted.fixed)
  delete legacyFixed.directPolicy
  const legacyState = wallpaperStateSchema.parse(legacyFixed.initialWallpaperState)
  legacyState.sourceRunId = legacyId
  legacyFixed.initialWallpaperState = toJson(legacyState)
  const legacySpec = { kind: admitted.kind, config: admitted.config, input: { ...admitted.input, sourceRunId: legacyId }, fixed: legacyFixed }
  await engine.create(executionSchema.parse({ ...legacySpec, specDigest: contentDigest(legacySpec) }), f.actor, wallpaper.worker(), 'completion-before-policy-fix')
  await f.jobs.drain()
  const recovered = await wallpaper.continue({ runId: legacyId, operationId: 'complete-with-saved-policy' }, f.actor)
  await f.jobs.drain()
  const recoveredFixed = specOf(engine.get(recovered.runId, f.actor)).fixed
  assert.deepEqual(recoveredFixed.directPolicy, admitted.fixed.directPolicy)
  assert.deepEqual(recoveredFixed.prompts, admitted.fixed.prompts)
  assert.equal(specOf(engine.get(legacyId, f.actor)).fixed.directPolicy, undefined)
  const selectedLegacyId = engine.operationRunId('selected-completion-before-policy-fix', f.actor)
  const selectedFixed = { ...legacyFixed, initialWallpaperState: toJson({ ...legacyState, sourceRunId: selectedLegacyId }) }
  const selectedSpec = { ...legacySpec, input: { ...legacySpec.input, sourceRunId: selectedLegacyId }, fixed: selectedFixed }
  await engine.create(executionSchema.parse({ ...selectedSpec, specDigest: contentDigest(selectedSpec) }), f.actor, wallpaper.worker(), 'selected-completion-before-policy-fix')
  await f.jobs.drain()
  const selectedRecovery = await wallpaper.continue({ runId: selectedLegacyId, operationId: 'continue-saved-native-with-policy', retryImage: { imageVersionId: item.imageVersionId, revision: attempt.revision, step: 'rendering' } }, f.actor)
  await f.jobs.drain()
  assert.deepEqual(specOf(engine.get(selectedRecovery.runId, f.actor)).fixed.directPolicy, admitted.fixed.directPolicy)
  const alternativeId = engine.operationRunId('alternative-preview-parent', f.actor)
  const alternativePreview = imageVersionSchema.parse({ ...preview, id: randomUUID() })
  const alternativeSpec = { ...spec, input: { ...spec.input, sourceRunId: alternativeId } }
  await engine.create(executionSchema.parse({ ...alternativeSpec, specDigest: contentDigest(alternativeSpec) }), f.actor, async ctx => {
    await ctx.save('cropping', { checkpoint: { wallpaper: toJson({ ...state, sourceRunId: alternativeId, items: [{ ...item, attempts: [{ ...attempt, expansionPreview: { kind: 'expansion', imageVersionId: alternativePreview.id } }] }] }) } }, [alternativePreview])
    return 'target-met'
  }, 'alternative-preview-parent')
  await f.jobs.drain()
  await assert.rejects(direct.startPreviewReview({ ...request, operationId: 'duplicate-original-completion', sources: [{ runId: parentId }, { runId: alternativeId }] }, f.actor, signal),
    (error: unknown) => error instanceof CuratorError && error.code === 'invalid-input')
  const blockedId = engine.operationRunId('blocked-preview-parent', f.actor)
  const blockedSpec = { ...spec, input: { ...spec.input, sourceRunId: blockedId } }
  await engine.create(executionSchema.parse({ ...blockedSpec, specDigest: contentDigest(blockedSpec) }), f.actor, async ctx => {
    await ctx.save('cropping', { checkpoint: { wallpaper: toJson({ ...state, sourceRunId: blockedId, items: [{ ...item, attempts: [{ ...attempt, checks: ['source-extremum-unconfirmed:bottom:glass'] }] }] }) } })
    return 'target-met'
  }, 'blocked-preview-parent')
  await f.jobs.drain()
  await assert.rejects(direct.startPreviewReview({ ...request, operationId: 'blocked-preview-completion', sources: [{ runId: blockedId }] }, f.actor, signal),
    (error: unknown) => error instanceof CuratorError && error.code === 'constraint-conflict')
})
