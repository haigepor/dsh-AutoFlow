/** Source inspection efficiency preserves every entity side and blocks missing pixel evidence. */
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'
import sharp from 'sharp'
import { z } from 'zod'
import { wallpaperSourceEdgeBatches, wallpaperSourceEdgeEvidence, wallpaperSourceOutlineTargets } from '../src/host/wallpaper-source-edges.ts'
import { wallpaperVisionInput } from '../src/host/wallpaper-vision.ts'
import { dataOf, specOf } from '../src/host/runtime.ts'
import { resolveWallpaperProcessing, wallpaperRepairPolicySchema } from '../src/shared/wallpaper-policy.ts'
import { wallpaperDecisionSettingsSchema } from '../src/shared/wallpaper-decision.ts'
import { wallpaperPlanSchema, wallpaperStateSchema } from '../src/shared/wallpaper.ts'
import { serviceFixture } from './helpers/service-fixture.ts'
import { wallpaperFixtureResponse } from './helpers/wallpaper-response.ts'

const expectedCase = z.object({ calls: z.array(z.string()) })
const expected = z.object({ promptVersion: z.string(), maxDecisionDetailRequests: z.number(), sourceIdentityContext: z.array(z.string()), unknown: expectedCase, 'frame-conflict': expectedCase, 'frame-corrected': expectedCase, 'frame-preserve': expectedCase, 'focal-uncertain': expectedCase })
  .parse(JSON.parse(await readFile(new URL('./expected/wallpaper-source-efficiency.json', import.meta.url), 'utf8')))

test('image-slot batching retains all 28 independently requested makeup sides', () => {
  const rects = [
    { x: 0, y: 0.075, width: 0.222, height: 0.528 }, { x: 0, y: 0.642, width: 0.503, height: 0.317 },
    { x: 0.348, y: 0.357, width: 0.206, height: 0.348 }, { x: 0.536, y: 0.217, width: 0.143, height: 0.338 },
    { x: 0.66, y: 0.289, width: 0.329, height: 0.191 }, { x: 0.531, y: 0.446, width: 0.469, height: 0.272 },
    { x: 0.476, y: 0.645, width: 0.524, height: 0.355 },
  ]
  const targets = wallpaperSourceOutlineTargets({ regions: [], objectRoles: rects.map((rect, index) => ({
    entityId: `product-${index}`, name: `Product ${index}`, role: 'primary', rect, sourceEdges: [], safetyClass: 'general', evidence: 'An independently displayed product.',
    sourceIntent: { framing: 'whole', visibility: 'visible', preserve: ['All visible parts'], relationships: [] },
  })) }, true)
  const prior = wallpaperSourceEdgeBatches(targets, 4, true), current = wallpaperSourceEdgeBatches(targets, 7, true)
  assert.equal(targets.length, 28)
  assert.equal(prior.length, 7)
  assert.equal(current.length, 4)
  assert.deepEqual(current.flatMap(batch => batch.targets), targets)
  for (const batch of current) {
    assert.ok(batch.rects.length <= 7)
    for (const [index, target] of batch.targets.entries()) {
      const cropIndex = batch.cropIndexes[index]; assert.ok(cropIndex !== undefined)
      assert.deepEqual(batch.rects[cropIndex], target.rect)
    }
  }
})

test('identical attachments share bytes while full-crop IDs keep their source coordinates', async t => {
  const f = await serviceFixture(); t.after(() => f.cleanup()); await f.service.initialize()
  const bytes = await sharp({ create: { width: 320, height: 600, channels: 3, background: '#e598af' } })
    .composite([{ input: await sharp({ create: { width: 60, height: 100, channels: 3, background: '#650a32' } }).png().toBuffer(), left: 50, top: 200 }]).png().toBuffer()
  const provider = await f.providers.vision(f.service.config)
  const targets = [
    { entityId: 'bottle', name: 'Bottle', edge: 'left' as const, rect: { x: 0, y: 0, width: 1, height: 1 } },
    { entityId: 'bottle', name: 'Bottle', edge: 'bottom' as const, rect: { x: 0, y: 0.5, width: 1, height: 0.5 } },
  ]
  let index = 0
  const input = { requestId: 'deduplicated-source', taskBrief: 'Measure only visible source endpoints.', rules: [],
    images: [{ imageVersionId: 'source', role: 'wallpaper-original', digest: createHash('sha256').update(bytes).digest('hex'), mime: 'image/png', bytes }],
    detailRegions: targets.map(target => ({ imageVersionId: 'source', rect: target.rect })),
  }
  const historical = await wallpaperVisionInput(input, f.files, provider, 1280, new AbortController().signal, async () => `old-crop-${++index}`)
  assert.equal(historical.images.length, 3)
  index = 0
  const prepared = await wallpaperVisionInput({ ...input, deduplicateImages: true }, f.files, provider, 1280, new AbortController().signal, async () => `crop-${++index}`)
  assert.equal(prepared.images.length, 2)
  const usage = z.object({ identicalImageAliases: z.record(z.string(), z.string()) }).parse(prepared.usage)
  assert.deepEqual(usage.identicalImageAliases, { 'crop-1': 'source' })
  const evidence = wallpaperSourceEdgeEvidence(prepared, targets, [0, 1])
  assert.deepEqual(evidence.bindings.map(binding => ({ id: binding.cropImageVersionId, rect: binding.rect })), [
    { id: 'crop-1', rect: { x: 0, y: 0, width: 1, height: 1 } }, { id: 'crop-2', rect: { x: 0, y: 0.5, width: 1, height: 0.5 } },
  ])
  assert.equal(evidence.schema.safeParse({ measurements: [
    { cropImageVersionId: 'crop-1', edge: 'left', status: 'measured', coordinate: 0.15625, part: 'Bottle left edge' },
    { cropImageVersionId: 'crop-2', edge: 'bottom', status: 'unknown', reason: 'Endpoint remains hidden.' },
  ] }).success, true)
})

for (const coordinates of ['crop-local-v1', 'crop-local-grid-v2'] as const) test(`${coordinates} source requests hide transform arithmetic but retain audited geometry and real frame edges`, async t => {
  const f = await serviceFixture(); t.after(() => f.cleanup()); await f.service.initialize()
  const bytes = await sharp({ create: { width: 320, height: 600, channels: 3, background: '#e598af' } }).png().toBuffer()
  const provider = await f.providers.vision(f.service.config)
  const targets = [{ entityId: 'bottle', name: 'Bottle', edge: 'top' as const, rect: { x: 0.25, y: 0, width: 0.5, height: 0.6 }, cropBoundary: 0.2 }]
  const input = {
    requestId: 'crop-local-source', taskBrief: 'Inspect the supplied endpoint.', rules: [],
    protectedContent: expected.sourceIdentityContext,
    images: [{ imageVersionId: 'source', role: 'wallpaper-original', digest: createHash('sha256').update(bytes).digest('hex'), mime: 'image/png', bytes }],
    detailRegions: targets.map(target => ({ imageVersionId: 'source', rect: target.rect })),
    usage: { sourceEdgeTargets: targets.map(({ entityId, name, edge }) => ({ entityId, name, edge })) },
    wallpaperCoordinates: coordinates,
  }
  const prepared = await wallpaperVisionInput(input, f.files, provider, 1280, new AbortController().signal, async () => 'crop')
  const evidence = wallpaperSourceEdgeEvidence(prepared, targets, [0])
  const request = provider.describeRequest({ ...prepared, wallpaperOutputSchema: evidence.schema }, 'wallpaper-plan')
  const transmitted = z.object({ outputSchema: z.object({ properties: z.object({ measurements: z.object({ description: z.string() }) }) }), input: z.object({ protectedContent: z.array(z.string()), usage: z.object({
    coordinateInstructions: z.string(), sourceEdgeTargets: z.array(z.object({ entityId: z.string(), name: z.string(), edge: z.string() })),
    imageRepresentations: z.array(z.record(z.string(), z.unknown())),
  }) }) }).parse(JSON.parse(request.inputText))
  assert.deepEqual(transmitted.input.usage.sourceEdgeTargets, input.usage.sourceEdgeTargets)
  assert.deepEqual(transmitted.input.protectedContent, expected.sourceIdentityContext)
  assert.deepEqual(transmitted.input.usage.imageRepresentations, [
    { imageVersionId: 'source', sourceFrameEdges: ['left', 'right', 'top', 'bottom'] },
    { imageVersionId: 'crop', sourceImageVersionId: 'source', sourceFrameEdges: ['top'] },
  ])
  assert.match(transmitted.input.usage.coordinateInstructions, /only as a fraction within the bound crop/u)
  assert.doesNotMatch(transmitted.input.usage.coordinateInstructions, /map local coordinates through sourceRect/u)
  const bound = z.array(z.object({ entityId: z.string(), edge: z.string(), cropImageVersionId: z.string(), cropBoundary: z.number() }))
    .parse(JSON.parse(transmitted.outputSchema.properties.measurements.description))
  assert.deepEqual(bound.map(({ cropBoundary: _cropBoundary, ...row }) => row), [{ entityId: 'bottle', edge: 'top', cropImageVersionId: 'crop' }])
  assert.ok(Math.abs((bound[0]?.cropBoundary ?? 0) - 1 / 3) < 1e-12)
  const audit = z.object({ imageRepresentations: z.array(z.object({ sourceRect: z.object({ x: z.number(), y: z.number(), width: z.number(), height: z.number() }).optional() })) }).parse(request.sourceViewGeometry)
  assert.deepEqual(audit.imageRepresentations[1]?.sourceRect, targets[0]?.rect)
  assert.deepEqual(evidence.bindings[0]?.rect, targets[0]?.rect)
  assert.equal(request.maxOutputTokens, provider.config.maxOutputTokens)
  const { wallpaperCoordinates: _wallpaperCoordinates, ...historicalInput } = input
  const historical = await wallpaperVisionInput(historicalInput, f.files, provider, 1280, new AbortController().signal, async () => 'crop')
  assert.match(z.object({ coordinateInstructions: z.string() }).parse(historical.usage).coordinateInstructions, /map local coordinates through sourceRect/u)
})

for (const mode of ['unknown', 'frame-conflict', 'frame-corrected', 'frame-preserve', 'focal-uncertain'] as const) test(`source admission ${mode} stops only on missing evidence or confirmed conflicts`, async t => {
  const f = await serviceFixture(undefined, { maxVisionCalls: 3 }); t.after(() => f.cleanup())
  f.service.config.wallpaper.processing = resolveWallpaperProcessing({ sourceInspectionCoordinates: undefined })
  f.service.config.wallpaper.decision = wallpaperDecisionSettingsSchema.parse({ enabled: false, maxDetailRequests: expected.maxDecisionDetailRequests })
  f.service.config.wallpaper.repairPolicy = wallpaperRepairPolicySchema.parse(mode === 'frame-preserve' ? { mode: 'preserve' } : {})
  f.service.config.wallpaper.maxEditsPerImage = 0; f.service.config.wallpaper.maxReworks = 0
  await f.service.initialize()
  const path = join(f.root, 'multi-subject.png')
  await writeFile(path, await sharp({ create: { width: 720, height: 1280, channels: 3, background: '#e6acbb' } }).png().toBuffer())
  const requests: { kind: string; requestId?: string; effort?: string | undefined; images: number }[] = []
  const observation = (sourceId: string) => ({
    version: 1, imageVersionId: sourceId, mode: mode === 'focal-uncertain' ? 'uncertain' : 'group', ...(mode === 'focal-uncertain' ? { focalSubject: { name: 'Unresolved focal subject', entityIds: [], reason: 'No single focal unit can be established.' } } : {}), subject: 'Two products', evidence: 'Two separately displayed subjects.', priorities: [], anchors: [], truncations: [], uncertainties: [],
    objectRoles: [
      { entityId: 'left', name: 'Left product', role: 'primary', rect: { x: (mode === 'unknown' || mode === 'focal-uncertain') ? 0.1 : 0, y: 0.35, width: 0.3, height: 0.3 }, sourceEdges: (mode === 'unknown' || mode === 'focal-uncertain') ? [] : ['left'], safetyClass: mode === 'frame-conflict' || mode === 'frame-preserve' ? 'automobile' : 'general', evidence: 'A product at the left.', sourceIntent: { framing: (mode === 'unknown' || mode === 'focal-uncertain') ? 'whole' : 'partial', visibility: (mode === 'unknown' || mode === 'focal-uncertain') ? 'visible' : 'frame-cropped', preserve: ['All visible structure'], relationships: [], ...(mode !== 'frame-corrected' ? {} : { layoutFocus: { x: 0.05, y: 0.4, width: 0.2, height: 0.2 } }) } },
      { entityId: 'right', name: 'Right product', role: 'primary', rect: { x: 0.6, y: 0.35, width: 0.2, height: 0.3 }, sourceEdges: [], safetyClass: 'general', evidence: 'A complete product at the right.', sourceIntent: { framing: 'whole', visibility: 'visible', preserve: ['All visible structure'], relationships: [] } },
    ],
    regions: [], reason: 'Preserve both subjects.', editPrompt: 'Extend only the existing background.',
  })
  f.http.request = async (_url, request) => {
    const envelope = z.object({ reasoning_effort: z.string().optional(), messages: z.array(z.object({ role: z.string(), content: z.union([z.string(), z.array(z.object({ text: z.string().optional() }).passthrough())]) })) })
      .parse(JSON.parse(Buffer.from(request.body ?? []).toString('utf8')))
    const content = envelope.messages.find(message => message.role === 'user')?.content
    assert.ok(Array.isArray(content)); const first = content[0]; assert.ok(first?.text)
    const descriptor = z.object({ outputSchema: z.object({ properties: z.record(z.string(), z.unknown()), required: z.array(z.string()).optional() }), input: z.object({
      requestId: z.string(), images: z.array(z.object({ imageVersionId: z.string(), role: z.string() })), protectedContent: z.array(z.string()).optional(),
      usage: z.object({ imageRepresentations: z.array(z.object({ imageVersionId: z.string(), sourceRect: z.object({ x: z.number(), y: z.number(), width: z.number(), height: z.number() }).optional() })) }).passthrough(),
    }) }).parse(JSON.parse(first.text))
    const input = descriptor.input, source = input.images.find(image => image.role === 'wallpaper-original'); assert.ok(source)
    const sourceId = source.imageVersionId
    const plan = observation(sourceId)
    // General subjects may cross a side; this fixture requires the protected top contact to force source-only correction.
    if (mode === 'frame-corrected') {
      const left = plan.objectRoles[0]; assert.ok(left)
      left.rect = { x: 0.35, y: 0, width: 0.3, height: 0.3 }; left.sourceEdges = ['top']
      left.sourceIntent.layoutFocus = { x: 0.4, y: 0.05, width: 0.2, height: 0.2 }
    }
    let output: unknown
    if (descriptor.outputSchema.properties.findings && input.requestId.includes(':framing:')) {
      requests.push({ kind: 'framing', effort: envelope.reasoning_effort, images: input.images.length })
      const crops = input.usage.imageRepresentations.filter(view => view.sourceRect)
      const crop = crops[0]; assert.ok(crop)
      const framingProperties = z.object({ items: z.object({ properties: z.record(z.string(), z.unknown()) }) }).parse(descriptor.outputSchema.properties.findings).items.properties
      const framingIds = z.object({ enum: z.array(z.string()) }).parse(framingProperties.entityId).enum
      output = { version: 'wallpaper-source-framing-v1', imageVersionId: sourceId, result: mode === 'frame-corrected' ? 'corrected' : 'confirmed', reason: 'The local pixels establish the source frame contacts.',
        findings: plan.objectRoles.filter(object => framingIds.includes(object.entityId)).map(object => ({ entityId: object.entityId, rect: mode === 'frame-corrected' && object.entityId === 'left' ? { ...object.rect, y: 0.03 } : object.rect,
          sourceEdges: mode === 'frame-corrected' ? [] : object.sourceEdges,
          sourceVisibility: mode === 'frame-corrected' ? 'visible' : object.sourceIntent.visibility,
          ...(object.entityId === 'left' && mode === 'frame-corrected' ? { layoutFocus: { x: 0.4, y: 0.08, width: 0.2, height: 0.1 } } : {}),
          ...(framingProperties.frameEdgeAssessments ? { frameEdgeAssessments: mode === 'frame-corrected' ? [] : object.sourceEdges.map(edge => ({ edge, kind: 'keep-contact' })) } : {}),
          evidenceImageVersionIds: [crop.imageVersionId], reason: 'Local original pixels determine this boundary.' })) }
    } else if (descriptor.outputSchema.properties.measurements) {
      assert.ok(input.protectedContent, 'Local measurements retain the full-image entity identities instead of only a name and side')
      for (const object of plan.objectRoles) {
        const identity = input.protectedContent.find(text => text.startsWith(`entityId=${object.entityId};`))
        assert.ok(identity)
        assert.ok(identity.includes(`role=${object.role}`))
        assert.ok(identity.includes(object.evidence))
        for (const part of object.sourceIntent.preserve) assert.ok(identity.includes(`preserve: ${part}`))
        assert.doesNotMatch(identity, /"rect"|"layoutFocus"/u)
      }
      requests.push({ kind: 'outline', effort: envelope.reasoning_effort, images: input.images.length })
      const targets = z.array(z.object({ cropImageVersionId: z.string(), edge: z.string() })).parse(JSON.parse(z.object({ description: z.string() }).parse(descriptor.outputSchema.properties.measurements).description))
      output = mode === 'unknown' ? wallpaperFixtureResponse(descriptor, { measurements: targets.map(target => ({ cropImageVersionId: target.cropImageVersionId, edge: target.edge, status: 'unknown', reason: 'The required endpoint is not distinguishable from the adjacent product.', obstacle: { kind: 'ambiguous-owner', part: 'Source endpoint', detail: 'The visible boundary blends into the adjacent product in this crop.' } })) })
        : wallpaperFixtureResponse(descriptor, { ...plan, objectRoles: plan.objectRoles.map(object => object.entityId === 'left' ? { ...object, rect: { ...object.rect, ...(mode === 'frame-corrected' ? { y: 0.03 } : { x: 0.1 }) } } : object) })
    } else {
      requests.push({ kind: 'plan', requestId: input.requestId, effort: envelope.reasoning_effort, images: input.images.length })
      output = wallpaperFixtureResponse(descriptor, plan)
    }
    return { status: 200, headers: { 'content-type': 'application/json' }, bytes: Buffer.from(JSON.stringify({ choices: [{ message: { content: JSON.stringify(output) }, finish_reason: 'stop' }] })) }
  }
  const { runId } = z.object({ runId: z.string() }).parse(await f.action('direct-crop-start', { operationId: `efficient-${mode}`, name: mode, source: { kind: 'local', files: [{ path, name: 'multi-subject.png' }] } }))
  await f.jobs.drain()
  const run = f.domain.require('run', runId), state = wallpaperStateSchema.parse(dataOf(run).checkpoint.wallpaper), item = state.items[0]
  assert.ok(item, JSON.stringify(state))
  assert.equal(z.object({ sourceOutline: z.object({ version: z.string() }) }).parse(specOf(run).fixed.prompts).sourceOutline.version, expected.promptVersion)
  assert.deepEqual(requests.map(request => request.kind), expected[mode].calls, JSON.stringify({ item, requests, failures: f.repository.list('request').filter(row => row.state !== 'committed').map(row => row.data) }))
  assert.ok(requests.filter(request => request.kind !== 'plan').every(request => request.effort === 'low'))
  assert.equal(requests.find(request => request.kind === 'plan')?.effort, 'low')
  assert.equal(item.attempts.some(attempt => !!attempt.generation), false)
  if (mode === 'frame-corrected') {
    assert.equal(item.framingConflict?.resolution, 'cleared')
    assert.equal(item.attempts.at(-1)?.plan.objectRoles?.filter(object => object.role === 'primary').length, 2)
  } else {
    assert.equal(item.status, 'needs-review')
    assert.equal(item.attempts.length, 0)
    assert.equal(item.errorCode, undefined)
    if (mode === 'frame-preserve') assert.equal(item.framingConflict?.inspection?.status, 'resolved')
  }
})
