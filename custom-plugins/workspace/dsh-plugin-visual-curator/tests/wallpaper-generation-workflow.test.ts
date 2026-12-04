/** Isolated service execution retains provider receipts and independently reviews ordinarily resized delivery pixels. */
import assert from 'node:assert/strict'
import { wallpaperFixtureResponse } from './helpers/wallpaper-response.ts'
import { test } from 'node:test'
import { readFile as readExpected, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import sharp from 'sharp'
import { Context } from '@deepseek-ai/cordis'
import LlmRuntime, { type ImageGenerationTask, type ImageGenerationRequest } from '@deepseek-ai/dsh-llm'
import { brandString } from '@deepseek-ai/dsh-brand'
import LocalAttachmentStore from '../../../../packages/attachment/attachment-local/src/index.ts'
import { AttachmentError } from '@deepseek-ai/dsh-attachment'
import { useHistoricalWallpaperCpu, serviceFixture, registerFixtureImageCatalog } from './helpers/service-fixture.ts'
import { dataOf, specOf } from '../src/host/runtime.ts'
import { wallpaperStateSchema, wallpaperReviewKeys, wallpaperViewSchema, wallpaperSettingsSchema } from '../src/shared/wallpaper.ts'
import { resolveWallpaperProcessing } from '../src/shared/wallpaper-policy.ts'
import { backgroundResolutionSettingsSchema } from '../src/shared/background-resolution.ts'
import { z } from 'zod'
import { wallpaperPromptPreparationPolicySchema } from '../src/shared/wallpaper-generation-brief.ts'
import { contentDigest } from '../src/domain/repository.ts'
import { wallpaperDecisionSettingsSchema } from '../src/shared/wallpaper-decision.ts'

for (const size of [{ width: 941, height: 1672, expected: 'expansion-ready', reconstruction: true, expansionTest: true }, { width: 941, height: 1672, expected: 'expansion-ready', reconstruction: true, expansionTest: true, appearance: true }, { width: 941, height: 1672, expected: 'expansion-ready', reconstruction: true, expansionTest: true, group: true }, { width: 1872, height: 3328, expected: 'passed', reconstruction: false, brief: true }, { width: 1872, height: 3328, expected: 'passed', reconstruction: false, brief: true, legacyBrief: true }, { width: 1872, height: 3328, expected: 'technical-failed', reconstruction: false, receiptFailure: true }, { width: 1872, height: 3328, expected: 'passed', reconstruction: false }, { width: 941, height: 1672, expected: 'passed', reconstruction: false }, { width: 941, height: 1672, expected: 'passed', reconstruction: true }, ...(['quality', 'format'] as const).map(finalFailure => ({ width: 941, height: 1672, expected: 'needs-review', reconstruction: true, brief: true, finalFailure })), { width: 1872, height: 3328, expected: 'needs-review', reconstruction: false, admissionFailure: true }, ...(['automatic', 'explicit-limit', 'limit'] as const).map(rework => ({ width: 1872, height: 3328, expected: rework === 'limit' ? 'needs-review' : 'passed', reconstruction: false, rework }))] as const) test(`background generation ${'expansionTest' in size ? 'stops at a sized expansion preview without qualification' + ('appearance' in size ? ' with source appearance references' : 'group' in size ? ' for a reduced group without detail references' : '') : 'finalFailure' in size ? `retains delivered pixels after a ${size.finalFailure} review failure` : 'brief' in size ? 'freezes the current prompt policy over configured generation briefs' + ('legacyBrief' in size ? ' with configured V2 preparation' : '') : 'rework' in size ? 'rework ' + size.rework : 'admissionFailure' in size ? 'retains the reference admission failure' : `retains one target canvas and ${size.reconstruction ? 'resizes with saved enhancement settings' : 'validates'} ${size.width}×${size.height} as ${size.expected}`}`, async () => {
  let exportDirectory = ''
  const f = await serviceFixture(undefined, {}, { pickLocalPaths: async kind => kind === 'folder' ? [exportDirectory] : null }), context = new Context(), llm = new LlmRuntime(context), attachments = new LocalAttachmentStore(context, { dshHome: f.root })
  exportDirectory = f.root
  registerFixtureImageCatalog(context, llm, 'isolated-images', ['isolated-high-model'])
  registerFixtureImageCatalog(context, llm, 'autoflow-codex', ['isolated-high-model'], ['fixture-subscription'])
  useHistoricalWallpaperCpu(f)
  if ('admissionFailure' in size || size.width === 941 && !size.reconstruction) f.service.config.wallpaper.decision = wallpaperDecisionSettingsSchema.parse({ enabled: true })
  if ('brief' in size) f.service.config.vision.wallpaperPromptPreparation = wallpaperPromptPreparationPolicySchema.parse({ version: 'legacyBrief' in size ? 'style-brief-v2' : 'style-brief-v3', enabled: true, reasoningEffort: 'high' })
  f.host.llm = llm; f.host.attachments = attachments
  f.service.config.wallpaper.imageProvider = 'isolated-images'; f.service.config.wallpaper.imageModel = 'isolated-high-model'
  f.service.config.wallpaper.backgroundResolution = backgroundResolutionSettingsSchema.parse({ version: 'espcn-background-v1', enabled: size.reconstruction })
  const rework = 'rework' in size ? size.rework : undefined
  let failFinal = 'finalFailure' in size
  if (rework === 'explicit-limit') f.service.config.wallpaper.maxEditsPerImage = 1
  if ('finalFailure' in size) f.service.config.wallpaper.maxEditsPerImage = 1
  const generationIds = new Set<string>()
  let dispatched = 0, reviews = 0, plans = 0, saved: ImageGenerationTask | undefined, submitted: ImageGenerationRequest | undefined
  const readFile = async (reference: Parameters<typeof attachments.readFileStream>[0]) => { const chunks: Uint8Array[] = []; for await (const chunk of attachments.readFileStream(reference)) chunks.push(chunk); return Buffer.concat(chunks) }
  const source = await sharp({ create: { width: 'group' in size ? 4000 : 2400, height: 1800, channels: 3, background: '#587181' } }).png().toBuffer(), path = join(f.root, 'original.png')
  await writeFile(path, source)
  const generated = await sharp({ create: { width: size.width, height: size.height, channels: 3, background: '#587181' } }).png().toBuffer()
  try {
    llm.getImageGeneration = async handle => { if (saved?.id !== handle.id) throw Object.assign(new Error('No receipt yet'), { code: 'IMAGE_GENERATION_NOT_FOUND' }); return saved }
    llm.startImageGeneration = async request => {
      dispatched++; submitted = request
      if ('receiptFailure' in size && dispatched === 1) return saved = { id: request.id!, provider: request.provider, model: request.model, taskId: brandString<import('@deepseek-ai/dsh-llm').ImageGenerationTaskId>('known-failed'), state: 'failed', images: [], error: { code: 'image-http-error', message: 'Known failed service receipt, no image produced.' } }
      assert(!generationIds.has(request.id!)); generationIds.add(request.id!)
      const result = dispatched > 1 ? await sharp({ create: { width: size.width, height: size.height, channels: 3, background: { r: 88, g: 113 + dispatched * 5, b: 129 } } }).png().toBuffer() : generated
      const original = await attachments.saveFile({ data: result, name: 'provider-original.png' }), preview = await attachments.saveImages([{ data: result, mediaType: 'image/png' }])
      return saved = { id: request.id!, provider: request.provider, model: request.model, taskId: brandString<import('@deepseek-ai/dsh-llm').ImageGenerationTaskId>('isolated-provider-task-' + dispatched), state: 'succeeded', images: [{ original, preview: preview[0]! }] }
    }
    const send = f.http.request.bind(f.http)
    f.http.request = async (url, request) => {
      if (!url.startsWith('https://vision.example.test')) return send(url, request)
      const envelope = z.object({ messages: z.array(z.object({ role: z.string(), content: z.union([z.string(), z.array(z.object({ text: z.string().optional() }).passthrough())]) })) }).parse(JSON.parse(Buffer.from(request.body!).toString('utf8')))
      const content = envelope.messages.find(row => row.role === 'user')!.content; assert(Array.isArray(content))
      const input = z.object({ input: z.object({ operation: z.string(), images: z.array(z.object({ imageVersionId: z.string(), role: z.string() })) }) }).parse(JSON.parse(content[0]!.text!)).input
      const plan = { version: 1, imageVersionId: input.images[0]!.imageVersionId, mode: 'single', subject: 'Isolated motorcycle-shaped subject', evidence: 'Scripted evidence for service execution only.', priorities: ['Keep the subject native pixels.'], anchors: ['Continuous sea horizon.'], truncations: [], uncertainties: [], regions: [{ name: 'Vehicle', role: 'subject', rect: { x: 0.1, y: 0.2, width: 0.8, height: 0.7 } }, { name: 'Tank', role: 'critical', rect: { x: 0.4, y: 0.4, width: 0.2, height: 0.1 } }], reason: 'Use the complete available safe area.', editPrompt: 'Continue the original sea and overcast sky without a rectangular transition; retain the tank and wheels.' }
      if ('appearance' in size) Object.assign(plan, { regions: plan.regions.map((region, index) => ({ ...region, entityId: `entity-${index}` })), objectRoles: plan.regions.map((region, index) => ({ entityId: `entity-${index}`, name: region.name, role: region.role === 'subject' ? 'primary' : 'critical-part', rect: region.rect, sourceEdges: [], evidence: 'Scripted visible source identity for the current protocol.', safetyClass: 'general' })) })
      if ('group' in size) {
        const subjects = [{ name: 'Left object', entityId: 'left', role: 'subject', rect: { x: 0.04, y: 0.2, width: 0.43, height: 0.7 } }, { name: 'Right object', entityId: 'right', role: 'subject', rect: { x: 0.52, y: 0.2, width: 0.43, height: 0.7 } }]
        const identity = { name: 'Left identity', entityId: 'left-mark', role: 'critical', rect: { x: 0.2, y: 0.4, width: 0.03, height: 0.05 } }
        Object.assign(plan, { mode: 'group', subject: 'Two independently scripted objects', regions: [...subjects, identity], objectRoles: [...subjects.map(region => ({ ...region, role: 'primary', sourceEdges: [], evidence: 'The full visible object is independent of its neighbor.', safetyClass: 'general' })), { ...identity, role: 'critical-part', sourceEdges: [], evidence: 'The saved marking identifies the left object.' }] })
      }
      const sourceId = input.images.find(image => image.role === 'wallpaper-original')!.imageVersionId
      const outputId = input.images.find(image => image.role === 'actual-wallpaper')?.imageVersionId
      if (input.operation === 'wallpaper-plan') plans++
      if (input.operation === 'wallpaper-decision') {
        const decision = z.object({ input: z.object({ usage: z.object({ decision: z.object({ planRevision: z.number(), concerns: z.array(z.object({ id: z.string(), scope: z.enum(['subject', 'critical', 'background', 'technical']).optional() })), reason: z.string() }) }) }) }).parse(JSON.parse(content[0]!.text!)).input.usage.decision
        const version = z.object({ outputSchema: z.object({ properties: z.object({ version: z.object({ const: z.string() }) }) }) }).parse(JSON.parse(content[0]!.text!)).outputSchema.properties.version.const
        const result = { version, imageVersionId: sourceId, planRevision: decision.planRevision, findings: decision.concerns.map(concern => ({ concernId: concern.id, scope: concern.scope ?? 'technical', classification: 'technical-failure', blocking: true, reason: 'The saved technical failure remains unresolved.', evidenceImageVersionIds: [sourceId] })), sourceExtent: { extent: 'unknown', reason: 'Technical recovery is not independent visual acceptance.' }, action: { kind: 'manual_review' }, reason: decision.reason }
        return { status: 200, headers: { 'content-type': 'application/json' }, bytes: Buffer.from(JSON.stringify({ choices: [{ message: { content: JSON.stringify(wallpaperFixtureResponse(JSON.parse(content[0]!.text!), result, f.repository.list('imageVersion'))) }, finish_reason: 'stop' }] })) }
      }
      if (input.operation === 'wallpaper-review') {
        reviews++
        assert.deepEqual(input.images.slice(0, 2).map(image => image.role), ['actual-wallpaper', 'wallpaper-original'], 'Both native and final checks compare the actual output with the original')
        assert(input.images.slice(2).every(image => image.role === 'wallpaper-original-detail-only' || image.role === 'actual-wallpaper-detail-only'), JSON.stringify(input.images.map(image => image.role)))
        for (const detail of input.images.slice(2)) assert.equal(f.domain.require('imageVersion', detail.imageVersionId).parentImageVersionId, detail.role === 'wallpaper-original-detail-only' ? sourceId : outputId)
      }
      const finalStage = input.operation === 'wallpaper-review'
      if ('finalFailure' in size && failFinal && finalStage && size.finalFailure === 'format') return { status: 200, headers: { 'content-type': 'application/json' }, bytes: Buffer.from(JSON.stringify({ choices: [{ message: { content: '{}' }, finish_reason: 'stop' }] })) }
      const reject = !!rework && (reviews === 1 || rework === 'limit') || failFinal && finalStage
      const result = input.operation === 'wallpaper-plan' ? plan : { reviewVersion: 'wallpaper-review-source-v1', subject: plan.subject, checks: { ...Object.fromEntries([...wallpaperReviewKeys, 'clarity'].map(key => [key, { result: reject && ['subject', 'style', 'clarity', 'background'].includes(key) ? 'violated' : 'satisfied', reason: 'Isolated scripted result, not real visual acceptance.' }])) }, issues: reject ? [{ kind: 'preservation', reason: 'Detail lost on the protected subject.' }, { kind: 'background', reason: 'A visible horizon seam remains.' }] : [], styleResults: [], subjectIntegrity: { mode: 'single', source: { extent: 'complete', reason: 'Scripted source.', imageVersionId: sourceId }, output: { extent: 'complete', reason: 'Scripted output.', imageVersionId: outputId }, task: { result: 'satisfied', reason: 'Scripted task.' } } }
      return { status: 200, headers: { 'content-type': 'application/json' }, bytes: Buffer.from(JSON.stringify({ choices: [{ message: { content: JSON.stringify(wallpaperFixtureResponse(JSON.parse(content[0]!.text!), result, f.repository.list('imageVersion'))) }, finish_reason: 'stop' }] })) }
    }
    await f.service.initialize()
    if ('appearance' in size || 'group' in size) f.service.config.wallpaper.compositionPolicy = wallpaperSettingsSchema.shape.compositionPolicy.unwrap().parse({ version: 'category-aware-v2' })
    if ('appearance' in size || 'group' in size) f.service.config.wallpaper.processing = resolveWallpaperProcessing({ acceptance: { version: 'practical-v2' } })
    if ('admissionFailure' in size) attachments.saveImages = async () => { throw new AttachmentError('Image exceeds the configured byte limit.', 'IMAGE_TOO_LARGE') }
    const receipt = z.object({ runId: z.string() }).parse(await f.action('direct-crop-start', { operationId: 'size-check', name: 'Isolated generation size check', source: { kind: 'local', files: [{ path, name: 'original.png' }] },
      ...('expansionTest' in size ? { expansionTest: true, imageRoute: { imageProvider: 'autoflow-codex', imageSourceId: 'fixture-subscription', imageModel: 'isolated-high-model' } } : {}) }))
    await f.jobs.drain()
    const run = f.domain.require('run', receipt.runId), item = wallpaperStateSchema.parse(dataOf(run).checkpoint.wallpaper).items[0]!
    if ('expansionTest' in size) {
      assert.equal(run.status, 'completed')
      assert.equal(item.status, 'expansion-ready', JSON.stringify({ error: item.errorCode, reason: item.reason, step: item.failedStep, checks: item.attempts.at(-1)?.checks, keys: Object.keys(item.attempts.at(-1) ?? {}) }))
      const attempt = item.attempts.at(-1)!
      assert.ok(attempt.expansionPreview && attempt.generatedImageId)
      assert.equal(attempt.expansionPreview.kind, 'expansion')
      assert.deepEqual([attempt.outputId, attempt.review, attempt.preResolutionReview, attempt.backgroundResolution], [undefined, undefined, undefined, undefined])
      assert.ok(submitted?.mask)
      const generationInput = attempt.generationInput
      assert.equal(generationInput?.version, 'appearance' in size ? 'wallpaper-edit-input-v10' : 'wallpaper-edit-input-v9', JSON.stringify({ references: generationInput?.references.map(r => r.role), plan: attempt.plan.regions, policy: specOf(run).fixed.expansionPreviewPrompt }))
      assert.deepEqual(generationInput.references.map(reference => reference.role), 'appearance' in size ? ['canvas', 'subject-detail'] : ['canvas'])
      assert.equal(submitted.background, 'opaque')
      assert.equal(submitted.references.length, 'appearance' in size ? 2 : 1)
      assert.equal(submitted.prompt.includes('图2'), 'appearance' in size)
      if ('group' in size) { assert.equal(attempt.plan.mode, 'group'); assert.ok(attempt.plan.placement.scale < 0.75); assert.equal(attempt.plan.objectRoles?.filter(object => object.role === 'primary').length, 2); assert.match(z.object({ text: z.string() }).parse(specOf(run).fixed.expansionPreviewPrompt).text, /图2/) }
      assert.equal(dispatched, 1)
      assert.equal(reviews, 0)
      assert.ok(submitted?.prompt.includes('appearance' in size || 'group' in size ? '顶部是硬安全线' : '安全区只是不得越过的限制，不是要放大填满的目标'))
      assert.ok(submitted.prompt.includes('不对图1已有内容再次缩放或平移'))
      if ('appearance' in size || 'group' in size) {
        assert.match(submitted.prompt, /本次明确列出的内部原图断口/)
        assert.match(submitted.prompt, /不能为容纳陪衬而缩小主角/)
        assert.equal(z.object({ version: z.string() }).parse(specOf(run).fixed.expansionPreviewPrompt).version, 'wallpaper-expansion-preview-placement-v8')
      }
      const recorded = { version: generationInput.version, prompt: submitted.prompt, referenceRoles: generationInput.references.map(reference => reference.role), background: generationInput.background, maskDimensionsMatch: generationInput.mask.width === submitted.references[0]?.width && generationInput.mask.height === submitted.references[0]?.height, status: item.status, reviewed: reviews > 0, outputId: attempt.outputId ?? null }
      if ('appearance' in size) {
        const scope = z.object({ name: z.string() }).parse(specOf(run).fixed.sourceEdgeScopeSkill)
        assert.deepEqual({ ...recorded, prompt: undefined, sourceEdgeScopeSkill: scope.name }, { ...JSON.parse(await readExpected(new URL('expected/wallpaper-expansion-preview-appearance.json', import.meta.url), 'utf8')), prompt: undefined })
        assert.match(recorded.prompt, /只核对原貌，不提供新构图/)
      } else {
        const expected = JSON.parse(await readExpected(new URL('expected/wallpaper-expansion-preview-source-lock.json', import.meta.url), 'utf8'))
        if ('group' in size) assert.deepEqual({ ...recorded, prompt: undefined }, { ...expected, prompt: undefined })
        if (!('group' in size)) assert.deepEqual(recorded, expected)
      }
      assert.equal(f.repository.list('selection').length, 0)
      const view = wallpaperViewSchema.parse(await f.action('wallpaper-read', { sourceRunId: run.id }))
      assert.equal(view.expansionTest, true)
      assert.deepEqual(view.artifactDimensions?.[attempt.expansionPreview.imageVersionId], { width: 1845, height: 3280 })
      assert.deepEqual(view.artifactDimensions?.[attempt.generatedImageId], { width: 941, height: 1672 })
      await assert.rejects(f.action('direct-crop-export', { runId: run.id, title: 'Expansion test' }), { code: 'constraint-conflict' })
      await assert.rejects(f.action('wallpaper-continue', { runId: run.id, operationId: 'review-test', review: { outputId: attempt.expansionPreview.imageVersionId } }), { code: 'constraint-conflict' })
      return
    }
    if ('finalFailure' in size) {
      const attempt = item.attempts.at(-1)!
      assert.equal(item.status, size.finalFailure === 'format' ? 'technical-failed' : 'needs-review', item.reason)
      assert.equal(wallpaperSettingsSchema.parse(specOf(run).fixed.wallpaper).decision?.enabled, false)
      assert.equal(specOf(run).fixed.resolutionPolicy, 'resize-only-v1')
      assert.equal(attempt.preResolutionReview, undefined); assert.equal(attempt.postResolutionReview, undefined)
      assert.equal(attempt.backgroundResolution, undefined)
      assert.ok(attempt.outputId)
      if (size.finalFailure === 'format') {
        assert.equal(item.errorCode, 'vision-invalid-output')
        assert.equal(item.failedStep, 'reviewing')
        assert.equal(attempt.review, undefined)
      }
      if (size.finalFailure === 'quality') assert.equal(attempt.review && 'clarity' in attempt.review.checks ? attempt.review.checks.clarity.result : undefined, 'violated')
      assert.equal(f.repository.list('selection').length, 0); assert.equal(dispatched, 1)
      await assert.rejects(f.action('direct-crop-export', { runId: run.id, title: 'Rejected final review' }), { code: 'constraint-conflict' })
      const digest = contentDigest(run)
      failFinal = false
      const child = z.object({ runId: z.string() }).parse(await f.action('wallpaper-continue', { runId: run.id, operationId: 'retry-final-quality', ...(size.finalFailure === 'format' ? { retryImage: { imageVersionId: item.imageVersionId, revision: attempt.revision, step: 'reviewing' } } : { review: { outputId: attempt.outputId } }) }))
      await f.jobs.drain()
      const recovered = wallpaperStateSchema.parse(dataOf(f.domain.require('run', child.runId)).checkpoint.wallpaper).items[0]!, accepted = recovered.attempts.at(-1)!
      assert.equal(recovered.status, 'passed', recovered.reason)
      assert.equal(z.object({ files: z.number() }).parse(await f.action('direct-crop-export', { runId: child.runId, title: 'Recovered final review' })).files, 1)
      assert.equal(dispatched, 1, 'Retrying final review never generates another image')
      assert.equal(recovered.edits, 1); assert.equal(accepted.outputId, attempt.outputId)
      assert.ok(accepted.review && 'actualLayout' in accepted.review)
      assert.equal(accepted.review.actualLayout.imageVersionId, attempt.outputId)
      assert.equal(f.repository.list('selection').length, 1)
      assert.equal(contentDigest(f.domain.require('run', run.id)), digest)
      if (size.finalFailure === 'format') assert.deepEqual({
        status: item.status, errorCode: item.errorCode, failedStep: item.failedStep,
        decisionEnabled: wallpaperSettingsSchema.parse(specOf(run).fixed.wallpaper).decision?.enabled,
        resolutionPolicy: specOf(run).fixed.resolutionPolicy, backgroundInference: attempt.backgroundResolution !== undefined,
        finalReviewMissing: attempt.review === undefined,
        qualified: f.repository.list('selection').some(row => row.runId === run.id),
        recoveredStatus: recovered.status, generationCalls: dispatched, edits: recovered.edits,
        reviewedSavedFinal: accepted.review.actualLayout.imageVersionId === attempt.outputId,
        parentUnchanged: contentDigest(f.domain.require('run', run.id)) === digest,
      }, JSON.parse(await readExpected(new URL('expected/wallpaper-final-review-format-recovery.json', import.meta.url), 'utf8')))
      return
    }
    if ('receiptFailure' in size) {
      assert.equal(item.status, 'technical-failed'); assert.equal(item.failedStep, 'rendering'); assert.equal(item.edits, 1)
      const previous = contentDigest(run), failedHandle = item.attempts[0]!.generation
      const child = z.object({ runId: z.string() }).parse(await f.action('wallpaper-continue', { runId: run.id, operationId: 'continue-known-failure' }))
      await f.jobs.drain()
      const recovered = wallpaperStateSchema.parse(dataOf(f.domain.require('run', child.runId)).checkpoint.wallpaper).items[0]!
      assert.equal(recovered.status, 'passed', recovered.reason); assert.equal(recovered.edits, 2); assert.equal(dispatched, 2)
      assert.deepEqual(recovered.attempts[0]!.generation, failedHandle)
      assert.notEqual(recovered.attempts[1]!.generation!.id, failedHandle!.id)
      assert.equal(contentDigest(f.domain.require('run', run.id)), previous)
      return
    }
    const attempt = item.attempts.at(-1)!
    if (rework) {
      assert.equal(wallpaperSettingsSchema.parse(specOf(run).fixed.wallpaper).decision?.enabled, false)
      if (rework === 'explicit-limit') {
        assert.equal(item.status, 'needs-review'); assert.equal(item.reason, 'edit-limit'); assert.equal(item.edits, 1)
        const digest = contentDigest(run)
        await assert.rejects(f.action('wallpaper-continue', { runId: run.id, operationId: 'respect-explicit-edit-limit', rework: { imageVersionId: item.imageVersionId, outputId: attempt.outputId!, revision: attempt.revision } }), { code: 'constraint-conflict' })
        assert.equal(wallpaperSettingsSchema.parse(specOf(run).fixed.wallpaper).maxEditsPerImage, 1)
        assert.equal(dispatched, 1); assert.equal(f.repository.list('selection').length, 0)
        assert.equal(contentDigest(f.domain.require('run', run.id)), digest)
        return
      }
      assert.equal(item.status, size.expected, JSON.stringify({ reason: item.reason, error: item.errorCode, failedStep: item.failedStep, keys: Object.keys(item.attempts.at(-1) ?? {}) }))
      const count = rework === 'limit' ? 5 : 2
      assert.equal(reviews, count); assert.equal(dispatched, count); assert.equal(item.edits, count)
      const productions = item.attempts.filter(attempt => attempt.outputId)
      assert.equal(plans, 1, 'Pixel repairs reuse confirmed source observations and geometry')
      assert.ok(productions.slice(1).every(attempt => attempt.retryTarget === 'rendering'))
      assert.match(submitted!.prompt, /Detail lost on the protected subject/)
      assert.match(submitted!.prompt, /A visible horizon seam remains/)
      assert.equal(new Set(productions.map(attempt => attempt.generation?.taskId)).size, count)
      assert.equal(f.repository.list('selection').length, rework === 'limit' ? 0 : 1)
      if (rework === 'limit') assert.equal(item.reason, 'edit-limit')
      return
    }
    if ('admissionFailure' in size) {
      assert.equal(wallpaperSettingsSchema.parse(specOf(run).fixed.wallpaper).decision?.enabled, true)
      assert.equal(item.status, 'needs-review'); assert.equal(item.errorCode, 'IMAGE_TOO_LARGE'); assert.equal(item.failedStep, 'rendering')
      assert.equal(item.decisions?.at(-1)?.response?.action.kind, 'manual_review')
      assert.equal(dispatched, 0); assert.equal(reviews, 0); assert.equal(attempt.generation, undefined); assert.equal(attempt.outputId, undefined)
      assert.equal(f.repository.list('selection').length, 0); assert.ok(item.originalId)
      return
    }
    assert.equal(item.status, size.expected, JSON.stringify({ reason: item.reason, errorCode: item.errorCode, failedStep: item.failedStep, backgroundResolution: attempt.backgroundResolution })); assert.equal(dispatched, 1); assert.equal(attempt.compositionMode, 'generated-canvas-v1')
    assert.deepEqual(attempt.generationInput!.references.map(reference => reference.role), ['canvas', 'original', 'layout-only'])
    if ('brief' in size) { assert.equal(plans, 1); assert.equal(z.object({ enabled: z.boolean() }).parse(specOf(run).fixed.generationPromptPolicy).enabled, false); assert.equal(attempt.generationBrief, undefined); assert.match(submitted!.prompt, /不生成矩形贴片、拼接边界/); assert.doesNotMatch(submitted!.prompt, /Host会在交付时逐像素恢复/); assert.equal(dispatched, 1); assert.equal(dataOf(run).budget.vision, plans + reviews) }
    assert.equal(attempt.generation!.taskId, saved!.taskId); assert.equal(attempt.generationInput!.prompt, submitted!.prompt)
    assert.equal(submitted!.mask, undefined, 'The positioned canvas is an input reference; the returned complete provider image owns the delivered pixels')
    assert.deepEqual(await readFile(saved!.images[0]!.original), generated)
    assert.equal(attempt.backgroundResolution, undefined)
    assert.equal(specOf(run).fixed.resolutionPolicy, 'resize-only-v1')
    const output = f.domain.require('imageVersion', attempt.outputId!)
    assert.deepEqual([output.geometry.width, output.geometry.height], [1845, 3280])
    assert.equal(reviews, 1); assert.equal(f.repository.list('selection').length, 1)
    assert.equal(attempt.preResolutionReview, undefined); assert.equal(attempt.postResolutionReview, undefined)
    if ('brief' in size) {
      const rereview = z.object({ runId: z.string() }).parse(await f.action('wallpaper-continue', { runId: receipt.runId, operationId: 'rereview-keeps-authored-brief', review: { outputId: attempt.outputId! } }))
      await f.jobs.drain()
      const current = wallpaperStateSchema.parse(dataOf(f.domain.require('run', rereview.runId)).checkpoint.wallpaper).items[0]!
      assert.equal(current.status, 'passed', current.reason)
      assert.equal(current.edits, 1); assert.equal(plans, 1); assert.equal(dispatched, 1)
      assert.deepEqual(current.attempts.at(-1)!.generationBrief, attempt.generationBrief)
    }

  } finally { await f.cleanup(); await context.fiber.dispose() }
})
