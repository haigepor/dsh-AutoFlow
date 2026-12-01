import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import sharp from 'sharp'
import { settingsSchema } from '../src/host/config.ts'
import { cropSafety } from '../src/host/crop-test-geometry.ts'
import type { WallpaperPreparationSessions } from '../src/host/native-wallpaper-preparation-session.ts'
import { BudgetLedger, executionSchema, toJson } from '../src/host/runtime.ts'
import { WallpaperPreparations } from '../src/host/wallpaper-preparation.ts'
import { imageVersionSchema } from '../src/shared/model.ts'
import {
  wallpaperPreparationInstructions, wallpaperPreparationItemSchema, wallpaperPreparationEdgesSchema,
  type WallpaperPreparationEdge, type WallpaperPreparationObservation, type WallpaperPreparationPriorCrop,
} from '../src/shared/wallpaper-preparation.ts'
import { wallpaperItemSchema } from '../src/shared/wallpaper.ts'

const subject = {
  entityId: 'subject', name: 'Complete subject', role: 'primary', safetyClass: 'general',
  rect: { x: 0.4, y: 0.43, width: 0.1, height: 0.12 }, evidence: 'Single intact silhouette',
  sourceIntent: { framing: 'whole', visibility: 'visible', preserve: ['Original silhouette'], relationships: [] },
} satisfies WallpaperPreparationObservation['objectRoles'][number]
const backgroundBrief = { version: 'background-only-v1', setting: 'Studio', light: 'Soft left', palette: 'Grey', texture: 'Smooth', perspective: 'Level' }

async function fixture(options: {
  width?: number; height?: number; maxReferenceImages?: number; rect?: typeof subject.rect;
  uncertainties?: string[]; visibility?: WallpaperPreparationObservation['objectRoles'][number]['sourceIntent']['visibility'];
  supporting?: boolean;
  criticalPart?: boolean; automobile?: boolean;
  calibratedRect?: typeof subject.rect; interruptCalibration?: boolean;
  inspect?: (edgeId: string, seen: number, requestId: string) => WallpaperPreparationEdge;
} = {}) {
  const config = settingsSchema.parse({ limits: { maxReferenceImages: options.maxReferenceImages ?? 8 } })
  const binding = {
    sessionId: randomUUID(), title: 'Fixture', cropSessionId: randomUUID(), expansionSessionId: randomUUID(),
    provider: 'fixture', model: 'vision', workspaceId: 'workspace', workspacePath: 'workspace',
  }
  const spec = executionSchema.parse({ kind: 'crop', config, input: {}, specDigest: 'fixture', fixed: {
    wallpaperPreparation: binding, wallpaperPreparationInstructions,
  } })
  const geometry = { width: options.width ?? 144, height: options.height ?? 160, colorSpace: 'srgb', processorVersion: 'fixture' }
  const bytes = await sharp({ create: { ...geometry, channels: 3, background: '#829db8' } }).png().toBuffer()
  const image = imageVersionSchema.parse({
    schemaVersion: 1, profileId: 'profile', id: 'source', createdAt: '2026-11-21T00:00:00Z',
    kind: 'imageVersion', assetId: 'asset', versionKind: 'normalized',
    geometry, blob: { digest: '0'.repeat(64), byteLength: bytes.byteLength, mime: 'image/png', storageRef: 'source.png' },
  })
  const item = wallpaperItemSchema.parse({ imageVersionId: image.id, familyId: 'source-family', status: 'queued' })
  const ledger = new BudgetLedger(config.limits)
  const ctx = { runId: 'run', signal: new AbortController().signal, spec, ledger, checkAdmission() {} }
  const calls: Parameters<WallpaperPreparationSessions['ask']>[1][] = []
  const edgeCount = new Map<string, number>()
  let interrupted = false
  const ask: WallpaperPreparationSessions['ask'] = async (_binding, request) => {
    calls.push(request)
    assert.ok(request.images.length <= config.limits.maxReferenceImages)
    assert.equal(request.images[0]?.bytes, bytes)
    assert.equal(request.skill, wallpaperPreparationInstructions.skill)
    assert.deepEqual(request.roleSkills, wallpaperPreparationInstructions.roleSkills)
    const calibrating = request.requestId.includes('calibrate-observation')
    if (calibrating && options.interruptCalibration && !interrupted) {
      interrupted = true
      throw new Error('Interrupted after freezing calibration input')
    }
    const observedRect = calibrating ? options.calibratedRect ?? options.rect : options.rect
    const proposal = toJson(request.stage === 'observation' ? {
      mode: 'single', subject: 'Test subject', sourceMedium: 'photograph',
      evidence: 'Complete source', objectRoles: [
        { ...subject, safetyClass: options.automobile ? 'automobile' : 'general', rect: observedRect ?? subject.rect,
          sourceIntent: { ...subject.sourceIntent, visibility: options.visibility ?? 'visible' } },
        ...(options.criticalPart ? [{ ...subject, role: 'critical-part', entityId: 'chain', name: 'Pendant chain',
          rect: { x: 0.44, y: 0.54, width: 0.09, height: 0.08 } }] : []),
        ...(options.supporting ? [{ ...subject, role: 'supporting', entityId: 'backdrop', name: 'Background cloth' }] : []),
      ], uncertainties: options.uncertainties ?? [],
    } : request.stage === 'expansion' ? {
      backgroundBrief, summary: 'Continue background light.',
    } : {
      findings: request.images.slice(1).map(image => {
        const id = image.name.replace(/\.png$/, '')
        const seen = (edgeCount.get(id) ?? 0) + 1
        edgeCount.set(id, seen)
        return options.inspect?.(id, seen, request.requestId) ?? { id, result: 'clear' }
      }),
      summary: 'Inspected exact source strips.',
    })
    request.validateProposal?.(proposal)
    return {
      kind: 'wallpaper-preparation-receipt-v1', requestId: request.requestId,
      proposal, childSessionId: request.stage === 'expansion' ? binding.expansionSessionId : binding.cropSessionId,
      callId: `tool-${calls.length}`, turn: calls.length,
    }
  }
  const engine = new WallpaperPreparations(() => ({ ask }))
  const save = async () => { wallpaperPreparationItemSchema.parse(item.preparation) }
  return {
    item, calls, engine, source: image, bytes, ctx, save,
    run: (prior?: () => WallpaperPreparationPriorCrop | undefined) => engine.decide(ctx, item, image, bytes, config.wallpaper, save, prior),
  }
}

test('same-source crop independently checks every original edge with a low image-slot budget', async () => {
  const flow = await fixture({ maxReferenceImages: 3 })
  const decision = await flow.run()
  assert.equal(decision.kind, 'crop')
  assert.deepEqual(flow.item.preparation?.originalEdges.map(row => row.id).sort(), [
    'original-bottom', 'original-left', 'original-right', 'original-top',
  ])
  assert.equal(flow.calls.filter(call => call.stage === 'observation').length, 1)
  assert.equal(flow.calls.some(call => call.stage === 'expansion'), false)
  const previous = flow.calls.length
  assert.deepEqual(await flow.run(), decision)
  assert.equal(flow.calls.length, previous, 'saved boxes, strips and crop are replayable')
  await assert.rejects(flow.engine.decide(flow.ctx, flow.item, {
    ...flow.source, blob: { ...flow.source.blob, digest: '1'.repeat(64) },
  }, flow.bytes, flow.ctx.spec.config.wallpaper, flow.save), /different original pixels/)
})

test('confirmed cut at the original frame stops before publishing or planning expansion', async () => {
  const flow = await fixture({ inspect: id => id === 'original-left'
    ? { id, result: 'contains-subject', entityId: 'subject', part: 'Sleeve extends through the source frame' } : { id, result: 'clear' } })
  assert.equal((await flow.run()).kind, 'hold')
  assert.equal(flow.item.preparation?.phase, 'source-clipped')
  assert.equal(flow.item.preparation?.previewId, undefined)
  assert.equal(flow.calls.some(call => call.stage === 'expansion'), false)
})

test('a visible missed part widens the same box and repeats edge verification for the new crop', async () => {
  const flow = await fixture({ inspect: (id, seen) => id === 'discard-right' && seen === 1
    ? { id, result: 'contains-subject', entityId: 'subject', part: 'Outer tail tip', rect: { x: 0.4, y: 0.43, width: 0.3, height: 0.12 } }
    : { id, result: 'clear' } })
  const decision = await flow.run()
  assert.equal(decision.kind, 'crop')
  const state = flow.item.preparation
  assert.equal(state?.cropChecks.length, 2)
  assert.equal(state?.cropChecks[0]?.findings.find(edge => edge.id === 'discard-right')?.result, 'contains-subject')
  assert.ok(state?.cropChecks[1]?.findings.every(edge => edge.result === 'clear'))
  assert.ok((state.cropChecks[1]?.crop.left ?? 0) > (state.cropChecks[0]?.crop.left ?? 0))
  assert.equal(state.observation?.objectRoles[0]?.entityId, 'subject')
  assert.ok((state.observation?.objectRoles[0]?.rect.width ?? 0) > 0.29)
})

test('an original-frame clear finding widens a missed paw before crop selection and expansion without declaring the source clipped', async () => {
  const rect = { x: 0.15, y: 0.43, width: 0.72, height: 0.12 }
  const corrected = { ...rect, width: 0.83 }
  const flow = await fixture({ width: 144, height: 256, rect, inspect: id => id === 'original-right'
    ? { id, result: 'clear', entityId: 'subject', part: 'The complete rear paw extends beyond the initial box but stops before the original frame.', rect: corrected }
    : { id, result: 'clear' } })
  const result = await flow.run()
  assert.equal(result.kind, 'expand')
  assert.equal(flow.calls.filter(call => call.stage === 'observation').length, 1)
  assert.equal(flow.item.preparation?.originalEdges.find(edge => edge.id === 'original-right')?.result, 'clear')
  const saved = flow.item.preparation?.observation?.objectRoles[0]?.rect
  assert.ok(saved)
  assert.equal(saved.x, 0.15)
  assert.ok(Math.abs(saved.x + saved.width - 0.98) < 1e-12)
  assert.equal(saved.y, rect.y)
  assert.ok(Math.abs(saved.height - rect.height) < 1e-12)
  if (result.kind !== 'expand') throw new Error('Expected background expansion after correcting the paw extent.')
  assert.deepEqual(result.observation.objectRoles?.[0]?.rect, saved)
  assert.equal(flow.item.preparation?.crop, undefined)
  for (const finding of [
    { id: 'discard-right', result: 'clear', entityId: 'subject', part: 'No subject pixels.', rect: corrected },
    { id: 'original-right', result: 'unknown', entityId: 'subject', part: 'Paw endpoint cannot be seen.', rect: corrected },
  ]) assert.equal(wallpaperPreparationEdgesSchema.safeParse({ findings: [finding], summary: 'Cannot accept a contradictory correction.' }).success, false)
})

test('expansion uses the confirmed original boxes and holds when its placement removes uncertain pixels', async () => {
  const flow = await fixture({ width: 960, height: 540, rect: { x: 0.1, y: 0.43, width: 0.7, height: 0.12 },
    uncertainties: ['The hidden construction of this piece and the background textile are uncertain.'],
    inspect: (id, _seen, requestId) => requestId.includes('placement-edges') && id === 'discard-right'
      ? { id, result: 'unknown', part: 'Dark low-contrast rim' } : { id, result: 'clear' },
  })
  const decision = await flow.run()
  assert.equal(decision.kind, 'expand')
  assert.deepEqual(decision.observation.regions[0]?.rect, flow.item.preparation?.observation?.objectRoles[0]?.rect)
  assert.equal(decision.observation.regions[0]?.entityId, 'subject')
  assert.deepEqual(decision.observation.backgroundBrief, backgroundBrief)
  assert.deepEqual(decision.observation.uncertainties, [])
  assert.equal(flow.item.preparation?.observation?.uncertainties.length, 1)
  const placement = { left: 10, top: 0, width: 940, height: 540 }
  assert.equal(await flow.engine.confirmPlacement(flow.ctx, flow.item, flow.source, flow.bytes, placement, flow.save), false)
  assert.equal(flow.item.preparation?.phase, 'needs-evidence')
  assert.equal(flow.item.preparation?.placementCheck?.findings.find(row => row.id === 'discard-right')?.result, 'unknown')
  const previous = flow.calls.length
  assert.equal(await flow.engine.confirmPlacement(flow.ctx, flow.item, flow.source, flow.bytes, placement, flow.save), false)
  assert.equal(flow.calls.length, previous)
})

test('unresolved protected outlines pause after original-frame checking', async () => {
  const flow = await fixture({ visibility: 'uncertain' })
  assert.equal((await flow.run()).kind, 'hold')
  assert.equal(flow.item.preparation?.phase, 'needs-evidence')
  assert.equal(flow.item.preparation?.originalEdges.length, 4)
  assert.equal(flow.calls.some(call => call.stage === 'expansion'), false)
})

test('a supporting-only background edge cannot be submitted as a protected source cut', async () => {
  const flow = await fixture({ supporting: true, inspect: id => id === 'original-left'
    ? { id, result: 'contains-subject', entityId: 'backdrop', part: 'Background cloth continues outside the frame' }
    : { id, result: 'clear' },
  })
  await assert.rejects(flow.run(), /Report clear for a strip that only contains a supporting object/)
  assert.equal(flow.item.preparation?.phase, 'checking')
  assert.equal(flow.item.preparation?.originalEdges.length, 0)
})

test('a malformed strip submission names its extra, duplicate and missing IDs', async () => {
  const flow = await fixture({ inspect: id => ({
    id: id === 'original-top' ? 'notebook-extent' : id === 'original-bottom' ? 'original-left' : id, result: 'clear',
  }) })
  await assert.rejects(flow.run(), /Unexpected strip ID notebook-extent\. Repeated strip ID original-left\. Missing strip IDs original-top, original-bottom\./)
  assert.equal(flow.item.preparation?.originalEdges.length, 0)
})

const preciseSphere = { x: 0.24, y: 0.297, width: 0.557, height: 0.42 }
const overestimatedSphere = { x: 0.24, y: 0.216, width: 0.48, height: 0.49 }
const historicalSphere = {
  runId: 'verified-sphere-run', previewId: 'verified-sphere-preview', crop: { left: 75, top: 0, width: 1665, height: 2960 },
  subjectRegions: [{ name: 'Sphere', role: 'subject', safetyClass: 'general', rect: preciseSphere }],
} satisfies WallpaperPreparationPriorCrop

test('a same-source historical crop prompts independent remeasurement and fresh discard evidence', async () => {
  const flow = await fixture({ width: 1845, height: 3280, rect: overestimatedSphere, calibratedRect: preciseSphere, interruptCalibration: true })
  await assert.rejects(flow.run(() => historicalSphere), /Interrupted after freezing calibration input/)
  assert.ok(flow.item.preparation?.calibration)
  flow.item.preparation = wallpaperPreparationItemSchema.parse(flow.item.preparation)
  const route = await flow.run(() => { throw new Error('A resumed run must use its saved calibration source') })
  assert.equal(route.kind, 'crop')
  assert.deepEqual(route.crop, historicalSphere.crop)
  assert.deepEqual(route.evidence.calibration?.originalObservation.objectRoles[0]?.rect, overestimatedSphere)
  assert.equal(route.evidence.calibration?.prior.previewId, 'verified-sphere-preview')
  assert.deepEqual(route.evidence.observation?.objectRoles[0]?.rect, preciseSphere)
  const calibration = flow.calls.filter(call => call.requestId.includes('calibrate-observation'))
  assert.deepEqual(calibration.map(call => call.requestId), [calibration[0]?.requestId, calibration[0]?.requestId])
  assert.ok(calibration[1]?.prompt.includes('verified-sphere-run'))
  assert.deepEqual(flow.calls.at(-1)?.images.slice(1).map(({ name }) => name).sort(), ['discard-bottom.png', 'discard-left.png', 'discard-right.png'])
  assert.equal(flow.calls.some(call => call.stage === 'expansion'), false)
})

test('a remeasurement with no jointly safe crop waits for evidence without repeating calibration', async () => {
  const refined = { ...overestimatedSphere, y: 0.225 }
  const flow = await fixture({ width: 1845, height: 3280, rect: overestimatedSphere, calibratedRect: refined })
  const route = await flow.run(() => historicalSphere)
  assert.equal(route.kind, 'hold')
  assert.equal(flow.item.preparation?.phase, 'needs-evidence')
  assert.deepEqual(flow.item.preparation?.observation?.objectRoles[0]?.rect, refined)
  assert.equal(flow.calls.filter(call => call.requestId.includes('calibrate-observation')).length, 1)
  assert.equal(flow.calls.some(call => call.stage === 'expansion'), false)
})

test('an apparently safe crop contradicting prior source evidence is remeasured after its checks were saved', async () => {
  const incompleteSphere = { x: 0.125, y: 0.263, width: 0.38, height: 0.215 }
  const flow = await fixture({ width: 1845, height: 3280, rect: incompleteSphere, calibratedRect: preciseSphere, interruptCalibration: true })
  await assert.rejects(flow.run(() => historicalSphere), /Interrupted after freezing calibration input/)
  const before = wallpaperPreparationItemSchema.parse(flow.item.preparation)
  assert.ok(before.calibration)
  assert.equal(before.originalEdges.length, 4)
  const first = before.cropChecks[0]
  assert.ok(first)
  assert.ok(first.findings.every(row => row.result === 'clear'))
  const [firstCoverage] = cropSafety(flow.source.geometry, flow.ctx.spec.config.wallpaper, first.crop, historicalSphere.subjectRegions)
  assert.ok(firstCoverage && firstCoverage.retained < firstCoverage.minimum)
  flow.item.preparation = before
  const route = await flow.run(() => { throw new Error('Use the saved calibration source') })
  assert.equal(route.kind, 'crop')
  assert.deepEqual(route.crop, historicalSphere.crop)
  assert.equal(route.evidence.cropChecks.length, 2)
  assert.deepEqual(route.evidence.cropChecks[0], first)
  assert.ok(route.evidence.cropChecks[1]?.findings.every(row => row.result === 'clear'))
  assert.equal(flow.calls.filter(call => call.stage === 'observation' && !call.requestId.includes('calibrate-observation')).length, 1)
})

test('a small refined box cannot admit a crop that still violates prior protected source evidence', async () => {
  const incompleteSphere = { x: 0.125, y: 0.263, width: 0.38, height: 0.215 }
  const flow = await fixture({ width: 1845, height: 3280, rect: incompleteSphere, calibratedRect: incompleteSphere })
  const route = await flow.run(() => historicalSphere)
  assert.equal(route.kind, 'hold')
  assert.equal(flow.item.preparation?.phase, 'needs-evidence')
  assert.equal(flow.item.preparation?.calibration?.completed, true)
  assert.equal(flow.item.preparation?.crop, undefined)
})

test('a confirmed original cutoff does not consult the historical crop', async () => {
  const flow = await fixture({ width: 1845, height: 3280, rect: overestimatedSphere,
    inspect: id => id === 'original-left' ? { id, result: 'contains-subject', part: 'Subject extends out of original frame' } : { id, result: 'clear' },
  })
  const route = await flow.run(() => { throw new Error('Do not consult a historical crop if the original is clipped') })
  assert.equal(route.kind, 'hold')
  assert.equal(flow.item.preparation?.phase, 'source-clipped')
  assert.equal(flow.calls.some(call => call.requestId.includes('calibrate-observation')), false)
})

const safetyRect = { left: 24, top: 50, width: 92, height: 80 }

test('ordinary subjects do not spend a dedicated critical safety turn', async () => {
  const flow = await fixture()
  assert.equal((await flow.run()).kind, 'crop')
  const calls = flow.calls.length
  assert.equal(await flow.engine.confirmCriticalSafety(flow.ctx, flow.item, flow.source, flow.bytes, settingsSchema.parse({}).wallpaper, safetyRect, flow.save), true)
  assert.equal(flow.calls.length, calls)
})

for (const result of ['contains-subject', 'unknown'] as const) {
  test(`a critical chain at the bottom of the actual safety area holds when the strip reports ${result}`, async () => {
    const flow = await fixture({ criticalPart: true, inspect: id => id === 'safe-bottom'
      ? { id, result, entityId: 'chain', part: 'The chain end reaches the brown fabric' } : { id, result: 'clear' },
    })
    assert.equal((await flow.run()).kind, 'crop')
    assert.equal(await flow.engine.confirmCriticalSafety(flow.ctx, flow.item, flow.source, flow.bytes, settingsSchema.parse({}).wallpaper, safetyRect, flow.save), false)
    assert.equal(flow.item.preparation?.phase, 'needs-evidence')
    assert.match(flow.item.preparation?.summary ?? '', /底侧.*The chain end/)
    const check = flow.item.preparation?.criticalSafetyCheck
    assert.equal(check?.findings.find(row => row.id === 'safe-bottom')?.result, result)
    const pending = flow.calls.find(call => call.requestId.includes('critical-safety-edges'))
    assert.match(pending?.prompt ?? '', /Pendant chain/)
    assert.doesNotMatch(pending?.prompt ?? '', /"entityId":"subject"/)
  })
}

test('passing automobile safety strips replay only for the same source geometry and canonical evidence', async () => {
  const flow = await fixture({ automobile: true, maxReferenceImages: 3 })
  assert.equal((await flow.run()).kind, 'crop')
  const confirm = (rect = safetyRect) => flow.engine.confirmCriticalSafety(flow.ctx, flow.item, flow.source, flow.bytes, settingsSchema.parse({}).wallpaper, rect, flow.save)
  assert.equal(await confirm(), true)
  const checks = () => flow.calls.filter(call => call.requestId.includes('critical-safety-edges'))
  assert.equal(checks().length, 2)
  assert.deepEqual(checks().flatMap(call => call.images.slice(1).map(image => image.name)).sort(), [
    'safe-bottom.png', 'safe-left.png', 'safe-right.png', 'safe-top.png',
  ])
  assert.equal(await confirm(), true)
  assert.equal(checks().length, 2)
  const moved = { ...safetyRect, left: safetyRect.left + 1 }
  assert.equal(await confirm(moved), true)
  assert.equal(checks().length, 4)
  const row = flow.item.preparation?.observation?.objectRoles[0]
  assert.ok(row)
  row.rect = { ...row.rect, width: row.rect.width + 0.01 }
  assert.equal(await confirm(moved), true)
  assert.equal(checks().length, 6)
})
