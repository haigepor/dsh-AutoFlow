/** Complete source-edge audits run even when provisional boxes appear safely inside the output. */
import assert from 'node:assert/strict'
import test, { type TestContext } from 'node:test'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import sharp from 'sharp'
import { z } from 'zod'
import { applyWallpaperSourceOutline, wallpaperSourceEdgeCheck, wallpaperSourceEdgeEvidence, wallpaperSourceEdgeTargets, wallpaperSourceOutlineTargets } from '../src/host/wallpaper-source-edges.ts'
import { wallpaperGeometry } from '../src/shared/wallpaper-geometry.ts'
import { resolveWallpaperProcessing } from '../src/shared/wallpaper-policy.ts'
import { wallpaperPlanSchema, wallpaperPromptBundleSchema, wallpaperSettingsSchema, wallpaperStateSchema, type WallpaperPlan } from '../src/shared/wallpaper.ts'
import { wallpaperSourceOutlinePrompt } from '../src/shared/wallpaper-source-intent.ts'
import { completeCanvasWallpaperPrompts } from '../src/shared/wallpaper-prompts.ts'
import { CompatibleVisionProvider } from '../src/media/index.ts'
import { dataOf, specOf, toJson } from '../src/host/runtime.ts'
import { serviceFixture } from './helpers/service-fixture.ts'
import { wallpaperFixtureResponse } from './helpers/wallpaper-response.ts'

const original = { width: 1845, height: 3280 }
const priorSettings = wallpaperSettingsSchema.parse({
  processing: resolveWallpaperProcessing(),
  sourceIntentPolicy: {
    version: 'source-intent-v2', alignment: 'subject-fill-v1', wholeSubjectSafety: 'extrema-v3', boundaryInspection: 'projected-crop-v1',
  },
})

function dessertPlan(): WallpaperPlan {
  const subjects = [
    { entityId: 'plush-bear', name: 'Plush bear', rect: { x: 0.084, y: 0.312, width: 0.474, height: 0.396 } },
    { entityId: 'purple-dessert', name: 'Stemmed dessert glass', rect: { x: 0.472, y: 0.177, width: 0.423, height: 0.485 } },
  ]
  return wallpaperPlanSchema.parse({
    version: 1, imageVersionId: 'purple-dessert-source', mode: 'group', subject: 'Bear and stemmed dessert glass',
    evidence: 'Two complete foreground subjects on a tray.', priorities: [], anchors: [], truncations: [], uncertainties: [],
    regions: subjects.map(subject => ({ ...subject, role: 'subject', safetyClass: 'general' })),
    objectRoles: [
      ...subjects.map(subject => ({ ...subject, role: 'primary', evidence: 'A foreground subject.', sourceEdges: [], safetyClass: 'general',
        sourceIntent: { framing: 'whole', visibility: 'visible', preserve: ['The complete connected outline.'], relationships: [] } })),
      { entityId: 'vase', name: 'Supporting flowers', role: 'supporting', evidence: 'A background arrangement.',
        rect: { x: 0, y: 0.165, width: 0.345, height: 0.385 }, sourceEdges: ['left'], safetyClass: 'general' },
    ],
    placement: { scale: 0.7687499851277124, left: 228, top: 759 }, reason: 'Preserve both foreground subjects.',
  })
}

type OutlineTarget = ReturnType<typeof wallpaperSourceOutlineTargets>[number]

test('current endpoint crops retain the entity while historical directional strips can miss its connections', () => {
  const plan = dessertPlan()
  const checks = ['source-extremum-unconfirmed:top:Plush bear', 'source-extremum-unconfirmed:bottom:Plush bear']
  const geometry = wallpaperGeometry(original, plan, priorSettings, priorSettings.sourceIntentPolicy)
  const historical = wallpaperSourceEdgeTargets(plan, geometry, priorSettings, checks)
  const current = wallpaperSourceEdgeTargets(plan, geometry, priorSettings, checks, true)
  assert.equal(current.length, 2)
  const subject = plan.regions[0]; assert.ok(subject)
  for (const crop of current) {
    assert.ok(crop.rect.y <= subject.rect.y)
    assert.ok(crop.rect.y + crop.rect.height >= subject.rect.y + subject.rect.height)
    assert.ok(crop.rect.x <= subject.rect.x && crop.rect.x + crop.rect.width >= subject.rect.x + subject.rect.width)
  }
  assert(historical.some(crop => crop.rect.height < subject.rect.height))
  const evidence = sourceEvidence(current)
  assert.equal(evidence.schema.safeParse({ measurements: current.map((target, index) => ({ cropImageVersionId: `outline-crop-${index}`, ...(target.cropBoundary === undefined ? {} : { entityId: target.entityId }), edge: target.edge, status: 'unknown', reason: 'Visible endpoint still cannot be confirmed.' })) }).success, true)
})

function sourceEvidence(targets: readonly OutlineTarget[]) {
  return wallpaperSourceEdgeEvidence({
    requestId: 'independent-outline', taskBrief: 'Measure the complete source outlines.', rules: [],
    images: [
      { imageVersionId: 'purple-dessert-source', role: 'wallpaper-original', digest: 'source', mime: 'image/png', bytes: new Uint8Array() },
      ...targets.map((target, index) => ({ imageVersionId: `outline-crop-${index}`, role: 'wallpaper-original-detail-only',
        digest: `${target.entityId}-${target.edge}`, mime: 'image/png', bytes: new Uint8Array() })),
    ],
    usage: { imageRepresentations: targets.map((target, index) => ({ imageVersionId: `outline-crop-${index}`,
      sourceImageVersionId: 'purple-dessert-source', sourceRect: target.rect })) },
  }, targets, targets.map((_target, index) => index))
}

const confirmedEdges = {
  'plush-bear': { left: 0.065, right: 0.558, top: 0.402, bottom: 0.742 },
  'purple-dessert': { left: 0.47, right: 0.895, top: 0.22, bottom: 0.755 },
}

function measuredRows(targets: readonly OutlineTarget[], observedEdges = confirmedEdges) {
  return targets.map((target, index) => {
    const positions = target.entityId === 'plush-bear' ? observedEdges['plush-bear'] : observedEdges['purple-dessert']
    const horizontal = target.edge === 'left' || target.edge === 'right'
    const origin = horizontal ? target.rect.x : target.rect.y
    const span = horizontal ? target.rect.width : target.rect.height
    return { cropImageVersionId: `outline-crop-${index}`, edge: target.edge, ...(target.cropBoundary === undefined ? {} : { entityId: target.entityId }), status: 'measured' as const,
      coordinate: (positions[target.edge] - origin) / span, part: `Visible ${target.edge} endpoint` }
  })
}

function clearOutwardWitness(targets: readonly OutlineTarget[]) {
  const evidence = sourceEvidence(targets)
  const { measurements } = evidence.schema.parse({ measurements: targets.map((target, index) => ({
    cropImageVersionId: `outline-crop-${index}`, entityId: target.entityId, edge: target.edge, status: 'clear',
  })) })
  return { bindings: evidence.bindings, measurements }
}

test('new side views retain the whole estimated entity while historical views keep their midpoint cuts', () => {
  const base = dessertPlan(), prior = base.objectRoles?.[0]
  assert.ok(prior)
  const object = { ...prior, rect: { x: 0.625, y: 0.5, width: 0.125, height: 0.25 } }
  const plan = { ...base, objectRoles: [object] }
  assert.deepEqual(wallpaperSourceOutlineTargets(plan, true).map(target => ({ edge: target.edge, rect: target.rect })), [
    { edge: 'left', rect: { x: 0, y: 0, width: 0.75, height: 1 } },
    { edge: 'top', rect: { x: 0, y: 0, width: 1, height: 0.75 } },
    { edge: 'right', rect: { x: 0.625, y: 0, width: 0.375, height: 1 } },
    { edge: 'bottom', rect: { x: 0, y: 0.5, width: 1, height: 0.5 } },
  ])
  assert.deepEqual(wallpaperSourceOutlineTargets(plan).map(target => target.rect), [
    { x: 0, y: 0, width: 0.6875, height: 1 }, { x: 0, y: 0, width: 1, height: 0.625 },
    { x: 0.6875, y: 0, width: 0.3125, height: 1 }, { x: 0, y: 0.625, width: 1, height: 0.375 },
  ])
})

test('a complete outline audit includes the missed paws and glass base despite large provisional safe margins', () => {
  const plan = dessertPlan()
  const geometry = wallpaperGeometry(original, plan, priorSettings, priorSettings.sourceIntentPolicy)
  assert.deepEqual(geometry.checks, [])
  assert.deepEqual(wallpaperSourceEdgeTargets(plan, geometry, priorSettings), [])

  const targets = wallpaperSourceOutlineTargets(plan)
  assert.equal(targets.length, 8)
  for (const entityId of ['plush-bear', 'purple-dessert']) {
    assert.deepEqual(targets.filter(target => target.entityId === entityId).map(target => target.edge).sort(), ['bottom', 'left', 'right', 'top'])
  }
  assert.ok(targets.every(target => target.entityId !== 'vase'))
  for (const target of targets) {
    if (target.edge === 'left' || target.edge === 'right') {
      assert.equal(target.rect.y, 0)
      assert.equal(target.rect.height, 1)
      assert.equal(target.edge === 'left' ? target.rect.x : target.rect.x + target.rect.width, target.edge === 'left' ? 0 : 1)
    } else {
      assert.equal(target.rect.x, 0)
      assert.equal(target.rect.width, 1)
      assert.equal(target.edge === 'top' ? target.rect.y : target.rect.y + target.rect.height, target.edge === 'top' ? 0 : 1)
    }
  }
  const cupBottom = targets.find(target => target.entityId === 'purple-dessert' && target.edge === 'bottom')
  assert.ok(cupBottom && cupBottom.rect.y < 0.755 && cupBottom.rect.y + cupBottom.rect.height >= 0.755)
})

test('four independently confirmed sides correct missed feet and oversized background margins in both saved representations', () => {
  const plan = dessertPlan(), targets = wallpaperSourceOutlineTargets(plan), evidence = sourceEvidence(targets)
  const { measurements } = evidence.schema.parse({ measurements: measuredRows(targets) })
  const first = applyWallpaperSourceOutline(plan, targets, { bindings: evidence.bindings, measurements })
  assert.ok(first.disputes.length > 0)
  const corrected = applyWallpaperSourceOutline(plan, targets, { bindings: evidence.bindings, measurements }, clearOutwardWitness(first.disputes))
  assert.deepEqual(corrected.unresolved, [])
  for (const object of corrected.plan.objectRoles ?? []) {
    if (object.role === 'supporting') continue
    const expected = object.entityId === 'plush-bear' ? confirmedEdges['plush-bear'] : confirmedEdges['purple-dessert']
    assert.ok(Math.abs(object.rect.x - expected.left) < 1e-9)
    assert.ok(Math.abs(object.rect.y - expected.top) < 1e-9)
    assert.ok(Math.abs(object.rect.x + object.rect.width - expected.right) < 1e-9)
    assert.ok(Math.abs(object.rect.y + object.rect.height - expected.bottom) < 1e-9)
    assert.deepEqual(corrected.plan.regions.find(region => region.entityId === object.entityId)?.rect, object.rect)
  }
  assert.deepEqual(corrected.plan.objectRoles?.find(object => object.entityId === 'vase'), plan.objectRoles?.find(object => object.entityId === 'vase'))
  assert.equal(plan.objectRoles?.find(object => object.entityId === 'purple-dessert')?.rect.y, 0.177)
})

test('the live inward bear result holds until a separate crop confirms the excluded paws and side', () => {
  const prior = dessertPlan(), bear = prior.objectRoles?.find(object => object.entityId === 'plush-bear')
  assert.ok(bear)
  const rect = { x: 0.084, y: 0.4, width: 0.414, height: 0.327 }
  const plan = wallpaperPlanSchema.parse({ ...prior, mode: 'single', objectRoles: [{ ...bear, rect }],
    regions: [{ entityId: bear.entityId, name: bear.name, role: 'subject', rect, safetyClass: 'general' }] })
  const targets = wallpaperSourceOutlineTargets(plan), evidence = sourceEvidence(targets)
  const inwardEdges = { ...confirmedEdges, 'plush-bear': { left: 0.084, top: 0.4, right: 0.4586, bottom: 0.687 } }
  const { measurements } = evidence.schema.parse({ measurements: measuredRows(targets, inwardEdges) })
  const first = applyWallpaperSourceOutline(plan, targets, { bindings: evidence.bindings, measurements })
  assert.deepEqual(first.plan, plan)
  assert.deepEqual(first.disputes.map(target => target.edge).sort(), ['bottom', 'right'])
  assert.equal(first.unresolved.length, 4)
  for (const target of first.disputes) assert.equal(target.cropBoundary, inwardEdges['plush-bear'][target.edge])

  const witness = sourceEvidence(first.disputes)
  const outward = { ...confirmedEdges, 'plush-bear': { left: 0.084, top: 0.4, right: 0.558, bottom: 0.742 } }
  const observed = witness.schema.parse({ measurements: measuredRows(first.disputes, outward) })
  const corrected = applyWallpaperSourceOutline(plan, targets, { bindings: evidence.bindings, measurements }, {
    bindings: witness.bindings, measurements: observed.measurements,
  })
  assert.deepEqual(corrected.unresolved, [])
  const confirmed = corrected.plan.objectRoles?.[0]?.rect
  assert.ok(confirmed)
  assert.ok(Math.abs(confirmed.x + confirmed.width - 0.558) < 1e-9)
  assert.ok(Math.abs(confirmed.y + confirmed.height - 0.742) < 1e-9)

  const conflict = { ...confirmedEdges, 'plush-bear': { left: 0.084, top: 0.4, right: 0.48, bottom: 0.71 } }
  const conflicting = witness.schema.parse({ measurements: measuredRows(first.disputes, conflict) })
  const held = applyWallpaperSourceOutline(plan, targets, { bindings: evidence.bindings, measurements }, {
    bindings: witness.bindings, measurements: conflicting.measurements,
  })
  const conservative = held.plan.objectRoles?.find(object => object.entityId === 'plush-bear')?.rect
  assert.ok(conservative)
  assert.ok(Math.abs(conservative.x + conservative.width - 0.498) < 1e-9)
  assert.ok(Math.abs(conservative.y + conservative.height - 0.727) < 1e-9)
  assert.equal(held.unresolved.length, 0)
  const unknown = witness.schema.parse({ measurements: first.disputes.map((target, index) => ({
    cropImageVersionId: `outline-crop-${index}`, entityId: target.entityId, edge: target.edge, status: 'unknown', reason: 'The excluded paw is not resolved.',
  })) })
  const uncertain = applyWallpaperSourceOutline(plan, targets, { bindings: evidence.bindings, measurements }, {
    bindings: witness.bindings, measurements: unknown.measurements,
  })
  assert.deepEqual(uncertain.plan, plan)
  assert.equal(uncertain.unresolved.length, 4)
})

test('an unknown cup endpoint leaves that entity unchanged and retains a retryable missing-evidence check', () => {
  const plan = dessertPlan(), targets = wallpaperSourceOutlineTargets(plan), evidence = sourceEvidence(targets)
  const rows = measuredRows(targets).map(row => row.cropImageVersionId === `outline-crop-${targets.findIndex(target => target.entityId === 'purple-dessert' && target.edge === 'bottom')}`
    ? { cropImageVersionId: row.cropImageVersionId, edge: row.edge, status: 'unknown' as const, reason: 'The transparent base cannot be separated from the tray.' } : row)
  const { measurements } = evidence.schema.parse({ measurements: rows })
  const held = applyWallpaperSourceOutline(plan, targets, { bindings: evidence.bindings, measurements })
  assert.deepEqual(held.plan.objectRoles?.find(object => object.entityId === 'purple-dessert'), plan.objectRoles?.find(object => object.entityId === 'purple-dessert'))
  assert.deepEqual(held.plan.regions.find(region => region.entityId === 'purple-dessert'), plan.regions.find(region => region.entityId === 'purple-dessert'))
  assert.ok(held.unresolved.some(target => target.entityId === 'purple-dessert' && target.edge === 'bottom'))
  assert.ok(held.unresolved.map(wallpaperSourceEdgeCheck).includes('source-extremum-unconfirmed:bottom:Stemmed dessert glass'))
})

test('outline measurements remain bound to the supplied crop identities', () => {
  const targets = wallpaperSourceOutlineTargets(dessertPlan()), evidence = sourceEvidence(targets)
  const measurements = measuredRows(targets)
  assert.equal(evidence.schema.safeParse({ measurements: [{ ...measurements[0], cropImageVersionId: 'unrelated-image' }, ...measurements.slice(1)] }).success, false)
  const held = applyWallpaperSourceOutline(dessertPlan(), targets)
  assert.deepEqual(held.unresolved, targets)
})

test('a corrected outer outline cannot discard an existing source focus', () => {
  const plan = dessertPlan()
  const bear = plan.objectRoles?.find(object => object.entityId === 'plush-bear')
  assert.ok(bear?.sourceIntent)
  bear.sourceIntent.layoutFocus = { x: 0.1, y: 0.32, width: 0.25, height: 0.3 }
  const targets = wallpaperSourceOutlineTargets(plan), evidence = sourceEvidence(targets)
  const { measurements } = evidence.schema.parse({ measurements: measuredRows(targets) })
  const result = applyWallpaperSourceOutline(plan, targets, { bindings: evidence.bindings, measurements })
  assert.deepEqual(result.plan.objectRoles?.find(object => object.entityId === bear.entityId), bear)
  assert.equal(result.unresolved.filter(target => target.entityId === bear.entityId).length, 4)
})

test('a measured endpoint reaching the original frame keeps a previously whole entity unconfirmed', () => {
  const plan = dessertPlan(), targets = wallpaperSourceOutlineTargets(plan), evidence = sourceEvidence(targets)
  const rows = measuredRows(targets).map((row, index) => targets[index]?.entityId === 'purple-dessert' && row.edge === 'bottom'
    ? { ...row, coordinate: 1 } : row)
  const { measurements } = evidence.schema.parse({ measurements: rows })
  const held = applyWallpaperSourceOutline(plan, targets, { bindings: evidence.bindings, measurements })
  assert.deepEqual(held.plan.objectRoles?.find(object => object.entityId === 'purple-dessert')?.rect,
    plan.objectRoles?.find(object => object.entityId === 'purple-dessert')?.rect)
  assert.deepEqual(held.unresolved.filter(target => target.entityId === 'purple-dessert').map(target => target.edge).sort(), ['bottom', 'left', 'right', 'top'])
})

test('new source-outline instructions freeze independently while prior planning and review prompts retain their text', () => {
  const prior = completeCanvasWallpaperPrompts(priorSettings, true, true, true)
  const current = completeCanvasWallpaperPrompts(wallpaperSettingsSchema.parse({
    ...priorSettings, sourceIntentPolicy: { ...priorSettings.sourceIntentPolicy, outlineVerification: 'native-crops-v1' },
  }), true, true, true)
  assert.equal(prior.sourceOutline, undefined)
  assert.equal(current.sourceOutline?.version, 'wallpaper-source-outline-v2')
  assert.ok(current.sourceOutline?.text)
  const legacy = wallpaperPromptBundleSchema.parse({ ...current, sourceOutline: wallpaperSourceOutlinePrompt })
  assert.equal(legacy.sourceOutline?.version, 'wallpaper-source-outline-v1')
  assert.equal(legacy.sourceOutline?.text, wallpaperSourceOutlinePrompt.text)
  const { sourceOutline: _outline, ...unchanged } = current
  assert.deepEqual(unchanged, prior)
  assert.deepEqual(wallpaperPromptBundleSchema.parse(JSON.parse(JSON.stringify(prior))), prior)
  assert.deepEqual(wallpaperPromptBundleSchema.parse(JSON.parse(JSON.stringify(current))), current)
})

async function sourceOutlineAdmission(t: TestContext, resolveDetail = false, reuseForExpansion = false) {
  const f = await serviceFixture()
  t.after(() => f.cleanup())
  // Keep the four-side audit and inward corroboration frozen for these historical recovery cases.
  f.service.config.wallpaper.processing = resolveWallpaperProcessing({ sourceInspection: undefined, sourceInspectionGrouping: 'balanced-workers-v1', supportingContinuation: 'interior-structure-v1' })
  f.service.config.wallpaper.compositionPolicy = wallpaperSettingsSchema.shape.compositionPolicy.unwrap().parse({ version: 'category-aware-v1' })
  f.service.config.wallpaper.decision = { version: 'wallpaper-decision-v1', enabled: false, maxRoundsPerImage: 2, maxDetailRequests: 1 }
  f.service.config.wallpaper.maxEditsPerImage = 0
  f.service.config.wallpaper.maxReworks = 0
  f.providers.vision = async config => new CompatibleVisionProvider({ endpoint: config.vision.endpoint, model: config.vision.model,
    supportsMultiImage: true, maxImages: 3, maxImageBytes: 1_000_000, maxRequestBytes: 10_000_000,
    maxOutputTokens: 4000, temperature: 0, declaredModelVersion: 'three-slot-source-outline' }, f.http)
  await f.service.initialize()
  const path = join(f.root, 'two-complete-subjects.png')
  await writeFile(path, await sharp({ create: { width: 720, height: 1280, channels: 3, background: '#e4dcec' } })
    .composite([{ input: await sharp({ create: { width: 354, height: 435, channels: 3, background: '#ad9dc4' } }).png().toBuffer(), left: 47, top: 514 },
      { input: await sharp({ create: { width: 306, height: 685, channels: 3, background: '#806195' } }).png().toBuffer(), left: 338, top: 282 }]).png().toBuffer())
  const send = f.http.request.bind(f.http)
  const seen: { reasoningEffort?: string | undefined; requestId: string; targets: { entityId: string; edge: string; cropImageVersionId: string; cropBoundary?: number | undefined }[]; imageCount: number }[] = []
  let plans = 0, details = 0
  f.http.request = async (url, request) => {
    if (!url.startsWith('https://vision.example.test')) return send(url, request)
    const envelope = z.object({ reasoning_effort: z.string().optional(), messages: z.array(z.object({ role: z.string(), content: z.union([z.string(), z.array(z.object({ text: z.string().optional() }).passthrough())]) })) })
      .parse(JSON.parse(Buffer.from(request.body ?? []).toString('utf8')))
    const content = envelope.messages.find(message => message.role === 'user')?.content
    assert.ok(Array.isArray(content))
    const descriptor = z.object({ outputSchema: z.object({ properties: z.record(z.string(), z.unknown()) }).passthrough(), input: z.object({
      operation: z.string(), requestId: z.string(), taskBrief: z.string(), images: z.array(z.object({ imageVersionId: z.string(), role: z.string() })),
      usage: z.object({ imageRepresentations: z.array(z.object({ imageVersionId: z.string(), sourceRect: z.object({ x: z.number(), y: z.number(), width: z.number(), height: z.number() }).optional() })).optional() }).passthrough(),
    }) }).parse(JSON.parse(content[0]?.text ?? '{}'))
    assert.equal(descriptor.input.operation, 'wallpaper-plan', 'A source uncertainty must stop every downstream model step')
    const source = descriptor.input.images[0]
    assert.ok(source)
    const { placement: _placement, ...observation } = dessertPlan()
    let output: unknown
    if (!descriptor.outputSchema.properties.measurements && descriptor.input.requestId.includes(':detail:')) {
      details++
      const detail = z.object({ priorPlan: wallpaperPlanSchema, concerns: z.array(z.object({ id: z.string(), text: z.string() })) }).parse(descriptor.input.usage)
      const { placement: _placement, truncations: _truncations, ...observed } = detail.priorPlan
      const evidenceImageVersionIds = descriptor.input.images.filter(image => image.role === 'wallpaper-original-detail-only').map(image => image.imageVersionId)
      assert.ok(evidenceImageVersionIds.length > 0)
      output = wallpaperFixtureResponse(descriptor, {
        version: 'wallpaper-plan-detail-v3', imageVersionId: source.imageVersionId, backgroundTruncations: [],
        protectedSubjectExtent: { extent: 'complete', reason: 'The scripted detail observation claims the complete original outline.' },
        findings: detail.concerns.map(concern => ({ concernId: concern.id, result: 'resolved', reason: 'The scripted detail observation claims this concern is resolved.', evidenceImageVersionIds })),
        observation: { ...observed, uncertainties: [] },
      })
    } else if (!descriptor.outputSchema.properties.measurements) {
      plans++
      for (const object of observation.objectRoles ?? []) {
        if (object.role !== 'primary') continue
        const top = object.entityId === 'plush-bear' ? 0.402 : 0.22
        const bottom = object.rect.y + object.rect.height
        object.rect = { ...object.rect, y: top, height: bottom - top }
        const region = observation.regions.find(region => region.entityId === object.entityId)
        assert.ok(region)
        region.rect = object.rect
      }
      output = wallpaperFixtureResponse(descriptor, { ...observation, imageVersionId: source.imageVersionId,
        uncertainties: resolveDetail ? ['The transparent cup base needs independent detail confirmation.'] : [],
        editPrompt: 'Preserve both subjects and extend the matching background only.' })
    } else {
      assert.match(descriptor.input.taskBrief, /独立手势实体只从腕部到该手全部可见指尖/)
      assert.match(descriptor.input.taskBrief, /人物框仍另行包含同一条手臂和手掌/)
      const targets = z.array(z.object({ entityId: z.string(), edge: z.enum(['left', 'top', 'right', 'bottom']), cropImageVersionId: z.string(), cropBoundary: z.number().optional() }))
        .parse(JSON.parse(z.object({ description: z.string() }).parse(descriptor.outputSchema.properties.measurements).description))
      seen.push({ reasoningEffort: envelope.reasoning_effort, requestId: descriptor.input.requestId, targets, imageCount: descriptor.input.images.length })
      output = { measurements: targets.map(target => {
        if (target.entityId === 'purple-dessert' && target.edge === 'bottom') return { cropImageVersionId: target.cropImageVersionId, edge: target.edge,
          status: 'unknown', reason: 'The transparent glass base cannot be confirmed from the supplied pixels.' }
        const crop = descriptor.input.usage.imageRepresentations?.find(view => view.imageVersionId === target.cropImageVersionId)?.sourceRect
        assert.ok(crop)
        const horizontal = target.edge === 'left' || target.edge === 'right'
        const positions = target.entityId === 'plush-bear' ? confirmedEdges['plush-bear'] : confirmedEdges['purple-dessert']
        const observed = target.entityId === 'plush-bear' && target.cropBoundary === undefined
          ? { ...positions, right: 0.4586, bottom: 0.687 } : positions
        return { cropImageVersionId: target.cropImageVersionId, edge: target.edge,
          ...(target.cropBoundary === undefined ? {} : { entityId: target.entityId }), status: 'measured',
          coordinate: (observed[target.edge] - (horizontal ? crop.x : crop.y)) / (horizontal ? crop.width : crop.height), part: `Visible ${target.edge} endpoint` }
      }) }
    }
    return { status: 200, headers: { 'content-type': 'application/json' }, bytes: Buffer.from(JSON.stringify({ choices: [{ message: { content: JSON.stringify(output) }, finish_reason: 'stop' }] })) }
  }
  const { runId } = z.object({ runId: z.string() }).parse(await f.action('direct-crop-start', {
    operationId: 'independent-outline-three-slot', name: 'Source outline admission', source: { kind: 'local', files: [{ path, name: 'two-complete-subjects.png' }] },
  }))
  await f.jobs.drain()
  const run = f.domain.require('run', runId)
  const state = wallpaperStateSchema.parse(dataOf(run).checkpoint.wallpaper)
  const item = state.items[0], attempt = item?.attempts.at(-1)
  const requestErrors = f.repository.list('request').map(row => ({ state: row.state,
    ...z.object({ diagnostics: z.object({ issues: z.array(z.string()).optional() }).optional(), error: z.object({ code: z.string() }).optional() }).parse(row.data) }))
  assert.ok(item && attempt, JSON.stringify({ status: run.status, state, seen, requestErrors }))
  assert.equal(plans, 1)
  assert.ok(seen.filter(batch => batch.requestId.includes(':source-outline:')).every(batch => batch.reasoningEffort === 'medium'))
  assert.equal(details, resolveDetail ? 1 : 0)
  assert.equal(seen.filter(batch => batch.targets.every(target => target.cropBoundary === undefined)).length, resolveDetail ? 8 : 4)
  assert.equal(seen.filter(batch => batch.targets.some(target => target.cropBoundary !== undefined)).length, resolveDetail ? 2 : 1)
  assert.ok(seen.every(batch => batch.imageCount === 3 && batch.targets.length === 2))
  assert.equal(new Set(seen.flatMap(batch => batch.targets.map(target => `${target.entityId}:${target.edge}`))).size, 8)
  assert.equal(specOf(run).fixed.prompts && wallpaperPromptBundleSchema.parse(specOf(run).fixed.prompts).sourceOutline?.version, 'wallpaper-source-outline-v2')
  assert.equal(item.status, 'needs-review')
  assert.equal(item.reason, 'source-intent-unconfirmed')
  assert.ok(attempt.checks.includes('source-extremum-unconfirmed:bottom:Stemmed dessert glass'))
  assert.ok(attempt.pendingSourceEdges?.some(target => target.entityId === 'purple-dessert' && target.edge === 'bottom' && target.inspection === 'source-outline-v1'))
  const confirmedBear = attempt.plan.objectRoles?.find(object => object.entityId === 'plush-bear')?.rect
  assert.ok(confirmedBear)
  assert.ok(Math.abs(confirmedBear.x + confirmedBear.width - 0.558) < 1e-9)
  assert.ok(Math.abs(confirmedBear.y + confirmedBear.height - 0.742) < 1e-9)
  assert.equal(attempt.outputId, undefined)
  assert.equal(attempt.generation, undefined)
  assert.equal(attempt.review, undefined)
  if (reuseForExpansion) {
    const before = structuredClone(run)
    const seenBefore = seen.length
    const input = { operationId: 'saved-planning-expansion', name: 'Saved plan expansion preview',
      source: { kind: 'local', files: [{ path, name: 'two-complete-subjects.png' }] }, expansionTest: true,
      imageRoute: { imageProvider: 'autoflow-codex', imageSourceId: 'fixture-subscription', imageModel: 'gpt-image-2' },
      planningSource: { runId, imageVersionId: item.imageVersionId, revision: attempt.revision } }
    await assert.rejects(f.action('direct-crop-start', { ...input, operationId: 'unconfirmed-current-layout', planningSource: { ...input.planningSource, layoutPolicy: 'current' } }), { code: 'constraint-conflict' })
    await assert.rejects(f.action('direct-crop-start', { ...input, operationId: 'stale-planning-expansion', planningSource: { ...input.planningSource, revision: attempt.revision + 1 } }), { code: 'constraint-conflict' })
    const { expansionTest: _preview, ...ordinary } = input
    await assert.rejects(f.action('direct-crop-start', { ...ordinary, operationId: 'ordinary-planning-expansion' }), { code: 'invalid-input' })
    const different = join(f.root, 'different-original.png')
    await writeFile(different, await sharp({ create: { width: 720, height: 1280, channels: 3, background: '#221133' } }).png().toBuffer())
    await assert.rejects(f.action('direct-crop-start', { ...input, operationId: 'wrong-original-expansion', source: { kind: 'local', files: [{ path: different, name: 'different-original.png' }] } }), { code: 'constraint-conflict' })
    const receipt = z.object({ runId: z.string() }).parse(await f.action('direct-crop-start', input))
    await f.jobs.drain()
    const previewRun = f.domain.require('run', receipt.runId)
    assert.deepEqual(wallpaperSettingsSchema.parse(specOf(previewRun).fixed.wallpaper).repairPolicy, wallpaperSettingsSchema.parse(specOf(run).fixed.wallpaper).repairPolicy)
    const previewState = wallpaperStateSchema.parse(dataOf(previewRun).checkpoint.wallpaper)
    const saved = previewState.items[0], latest = saved?.attempts.at(-1)
    assert.ok(saved && latest)
    assert.deepEqual(f.domain.require('run', runId), before)
    assert.deepEqual(saved.attempts.slice(0, -1), item.attempts)
    assert.deepEqual(latest.plan.objectRoles?.find(object => object.entityId === 'plush-bear'), attempt.plan.objectRoles?.find(object => object.entityId === 'plush-bear'))
    assert.equal(plans, 1)
    assert.ok(seen.slice(seenBefore).every(batch => batch.targets.every(target => target.entityId === 'purple-dessert')))
    const actual = { stopAtExpansionPreview: specOf(previewRun).fixed.expansionTest,
      originalReused: saved.originalId === item.originalId, revision: latest.revision, status: saved.status,
      reason: saved.reason, checkedEntities: [...new Set(seen.slice(seenBefore).flatMap(batch => batch.targets.map(target => target.entityId)))],
      hasPreview: !!latest.expansionPreview, hasGeneration: !!latest.generation, hasReview: !!latest.review, hasOutput: !!latest.outputId,
      pendingEdges: latest.pendingSourceEdges?.map(target => target.edge),
    }
    assert.deepEqual(actual, JSON.parse(await readFile(new URL('expected/saved-planning-expansion.json', import.meta.url), 'utf8')))
  } else if (resolveDetail) {
    assert.equal(item.detailInspection?.status, 'resolved')
    assert.equal(attempt.detailAnalysis?.outcome, 'resolved')
    assert.equal(item.attempts.length, 2)
    assert.ok(seen.some(batch => batch.requestId.includes(':detail:') && batch.requestId.includes(':source-outline')))
    assert.ok(attempt.pendingSourceEdges?.every(target => target.inspection === 'source-outline-v1'))
  } else {
    const editedPlan = { ...attempt.plan, placement: { ...attempt.plan.placement, left: attempt.plan.placement.left + 1 } }
    const replacement = z.object({ runId: z.string() }).parse(await f.action('wallpaper-plan-update', {
      runId, imageVersionId: item.imageVersionId, plan: toJson(editedPlan), operationId: 'independent-outline-owner-adjustment',
    }))
    await f.jobs.drain()
    const next = wallpaperStateSchema.parse(dataOf(f.domain.require('run', replacement.runId)).checkpoint.wallpaper).items[0]
    const nextAttempt = next?.attempts.at(-1)
    assert.ok(next && nextAttempt)
    assert.equal(next.status, 'needs-review')
    assert.equal(next.reason, 'source-intent-unconfirmed')
    assert.ok(nextAttempt.checks.includes('source-extremum-unconfirmed:bottom:Stemmed dessert glass'))
    assert.ok(nextAttempt.pendingSourceEdges?.some(target => target.inspection === 'source-outline-v1'))
    assert.ok(nextAttempt.layoutAnalysisId, 'An owner plan adjustment must save its annotated held result before stopping')
    assert.notEqual(nextAttempt.layoutAnalysisId, attempt.layoutAnalysisId)
    assert.equal(nextAttempt.outputId, undefined)
    assert.equal(nextAttempt.generation, undefined)
    assert.equal(nextAttempt.review, undefined)
  }
}

test('normal local admission drains outline and disputed-edge batches with a three-image provider before holding an unknown base', { timeout: 20000 }, async t => {
  await sourceOutlineAdmission(t)
})

test('an expansion preview reuses saved source identities and confirmed outlines while an unknown cup still blocks generation', { timeout: 20000 }, async t => {
  await sourceOutlineAdmission(t, false, true)
})

test('a resolved detail observation retains the new plan outline hold when independent base evidence remains unknown', { timeout: 20000 }, async t => {
  await sourceOutlineAdmission(t, true)
})

test('recorded Desktop outline replies retain the outer ear range while including measured paws and glass base', async () => {
  const snapshot = z.object({
    plan: wallpaperPlanSchema,
    receipts: z.array(z.object({
      phase: z.enum(['measure', 'confirm']), batch: z.number().int().positive(), promptVersion: z.string(),
      targets: z.array(z.object({ entityId: z.string(), edge: z.enum(['left', 'top', 'right', 'bottom']), cropImageVersionId: z.string(),
        cropBoundary: z.number().optional(), sourceRect: z.object({ x: z.number(), y: z.number(), width: z.number(), height: z.number() }) })),
      measurements: z.array(z.unknown()),
    })),
    expected: z.object({ unresolvedEntityId: z.string(), unresolvedEdges: z.array(z.string()),
      retainedBearRect: z.object({ x: z.number(), y: z.number(), width: z.number(), height: z.number() }),
      confirmedDrinkBottom: z.number(), disputedBearEdge: z.string() }),
  }).parse(JSON.parse(await readFile(new URL('./expected/wallpaper-source-outline-recorded.json', import.meta.url), 'utf8')))
  const replay = (phase: 'measure' | 'confirm', targets: readonly OutlineTarget[]) => {
    const receipts = snapshot.receipts.filter(receipt => receipt.phase === phase)
    assert.equal(receipts.length, 2)
    const results = receipts.map(receipt => {
      const selected = receipt.targets.map(declared => {
        const target = targets.find(target => target.entityId === declared.entityId && target.edge === declared.edge)
        assert.ok(target, 'A recorded reply must bind to a requested entity side')
        return target
      })
      const evidence = wallpaperSourceEdgeEvidence({
        requestId: `recorded-${phase}-${receipt.batch}`, taskBrief: 'Replay the recorded native source evidence.', rules: [],
        images: [{ imageVersionId: snapshot.plan.imageVersionId, role: 'wallpaper-original', digest: 'recorded-source', mime: 'image/png', bytes: new Uint8Array() },
          ...receipt.targets.map(target => ({ imageVersionId: target.cropImageVersionId, role: 'wallpaper-original-detail-only',
            digest: target.cropImageVersionId, mime: 'image/png', bytes: new Uint8Array() }))],
        usage: { imageRepresentations: receipt.targets.map(target => ({ imageVersionId: target.cropImageVersionId,
          sourceImageVersionId: snapshot.plan.imageVersionId, sourceRect: target.sourceRect })) },
      }, selected, selected.map((_target, index) => index))
      for (const [index, declared] of receipt.targets.entries()) {
        if (declared.cropBoundary === undefined) continue
        const target = evidence.bindings[index]
        assert.ok(target?.cropBoundary !== undefined)
        const horizontal = target.edge === 'left' || target.edge === 'right'
        const localBoundary = (target.cropBoundary - (horizontal ? target.rect.x : target.rect.y)) / (horizontal ? target.rect.width : target.rect.height)
        assert.ok(Math.abs(localBoundary - declared.cropBoundary) < 1e-12)
      }
      return { bindings: evidence.bindings, measurements: evidence.schema.parse({ measurements: receipt.measurements }).measurements }
    })
    return { bindings: results.flatMap(result => result.bindings), measurements: results.flatMap(result => result.measurements) }
  }
  assert.equal(snapshot.receipts.length, 4)
  const targets = wallpaperSourceOutlineTargets(snapshot.plan)
  const measured = replay('measure', targets)
  assert.deepEqual(measured.bindings.map(binding => [binding.entityId, binding.edge]), targets.map(target => [target.entityId, target.edge]))
  const initial = applyWallpaperSourceOutline(snapshot.plan, targets, measured)
  const confirmed = replay('confirm', initial.disputes)
  const result = applyWallpaperSourceOutline(snapshot.plan, targets, measured, confirmed)
  assert.deepEqual(result.unresolved, [])
  assert.deepEqual(result.disputes, [])
  const bear = result.plan.objectRoles?.find(object => object.entityId === snapshot.expected.unresolvedEntityId)
  assert.ok(bear)
  assert.equal(bear.rect.y, snapshot.expected.retainedBearRect.y)
  assert.ok(bear.rect.x > 0.08 && bear.rect.x < 0.09)
  assert.ok(bear.rect.x + bear.rect.width > 0.50 && bear.rect.x + bear.rect.width < 0.52)
  assert.ok(bear.rect.y + bear.rect.height > 0.73 && bear.rect.y + bear.rect.height < 0.74)
  assert.deepEqual(result.plan.regions.find(region => region.entityId === snapshot.expected.unresolvedEntityId)?.rect, bear.rect)
  const glass = result.plan.objectRoles?.find(object => object.entityId === 'purple_drink')?.rect
  assert.ok(glass)
  assert.ok(Math.abs(glass.y + glass.height - snapshot.expected.confirmedDrinkBottom) < 1e-12)
  assert.ok(glass.y + glass.height > 0.75 && glass.y + glass.height < 0.76)
  assert.deepEqual(result.plan.regions.find(region => region.entityId === 'purple_drink')?.rect, glass)
})
