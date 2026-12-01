/** Risk-guided source checks retain required evidence without repeating distant, complete sides. */
import assert from 'node:assert/strict'
import test from 'node:test'
import { applyWallpaperSourceOutline, wallpaperSourceEdgeBatches, wallpaperSourceEdgeEvidence, wallpaperSourceOutlineTargets, wallpaperSourceRiskTargets } from '../src/host/wallpaper-source-edges.ts'
import { resolveWallpaperProcessing } from '../src/shared/wallpaper-policy.ts'
import { wallpaperPlanSchema, wallpaperSettingsSchema, type WallpaperObjectRole, type WallpaperPlan } from '../src/shared/wallpaper.ts'

const original = { width: 1000, height: 1000 }
const settings = wallpaperSettingsSchema.parse({ processing: resolveWallpaperProcessing(undefined, 'native') })
const subject: WallpaperObjectRole = {
  entityId: 'subject', name: 'Foreground subject', role: 'primary', safetyClass: 'general',
  evidence: 'A complete, independently presented foreground subject.',
  rect: { x: 0.25, y: 0.25, width: 0.375, height: 0.375 }, sourceEdges: [],
}
function sourcePlan(objectRoles: WallpaperObjectRole[] = [subject]): WallpaperPlan {
  return wallpaperPlanSchema.parse({
    version: 1, imageVersionId: 'source', mode: objectRoles.length === 1 ? 'single' : 'group',
    subject: 'Foreground subjects', evidence: 'Complete source outlines observed in the full original.',
    priorities: [], anchors: [], truncations: [], uncertainties: [], objectRoles,
    regions: objectRoles.filter(object => object.role !== 'supporting').map(object => ({
      entityId: object.entityId, name: object.name, rect: object.rect,
      role: object.role === 'critical-part' ? 'critical' : 'subject', safetyClass: object.safetyClass,
    })),
    placement: { scale: 1, left: 400, top: 1200 }, reason: 'Keep the source subjects at a visible scale.',
  })
}
type Target = ReturnType<typeof wallpaperSourceOutlineTargets>[number]
function evidenceFor(targets: readonly Target[]) {
  return wallpaperSourceEdgeEvidence({
    requestId: 'risk-guided-source', taskBrief: 'Inspect the requested original endpoints.', rules: [],
    images: [
      { imageVersionId: 'source', role: 'wallpaper-original', digest: 'source', mime: 'image/png', bytes: new Uint8Array() },
      ...targets.map((_target, index) => ({ imageVersionId: `crop-${index}`, role: 'wallpaper-original-detail-only',
        digest: `crop-${index}`, mime: 'image/png', bytes: new Uint8Array() })),
    ],
    usage: { imageRepresentations: targets.map((target, index) => ({
      imageVersionId: `crop-${index}`, sourceImageVersionId: 'source', sourceRect: target.rect,
    })) },
  }, targets, targets.map((_target, index) => index))
}
function measured(targets: readonly Target[], position: number) {
  const evidence = evidenceFor(targets)
  const result = evidence.schema.parse({ measurements: targets.map((target, index) => {
    const horizontal = target.edge === 'left' || target.edge === 'right'
    const origin = horizontal ? target.rect.x : target.rect.y
    const span = horizontal ? target.rect.width : target.rect.height
    return { cropImageVersionId: `crop-${index}`, edge: target.edge, status: 'measured',
      coordinate: (position - origin) / span, part: 'Visible connected endpoint' }
  }) })
  return { bindings: evidence.bindings, measurements: result.measurements }
}

test('new admission freezes two native format recoveries while historical settings keep it absent', () => {
  assert.equal(settings.processing?.nativeEvidenceFormatRetries, 2)
  assert.equal(resolveWallpaperProcessing({ nativeEvidenceFormatRetries: 0 }, 'native').nativeEvidenceFormatRetries, 0)
  assert.equal(wallpaperSettingsSchema.parse({ processing: {} }).processing?.nativeEvidenceFormatRetries, undefined)
  for (const value of [-1, 3, 1.5]) assert.throws(() => resolveWallpaperProcessing({ nativeEvidenceFormatRetries: value }, 'native'))
})

test('a distant complete primary skips safe sides under risk-guided-v2 while near-top and historical policies retain required checks', () => {
  const plan = sourcePlan(), targets = wallpaperSourceOutlineTargets(plan, true)
  assert.deepEqual(wallpaperSourceRiskTargets(plan, targets, original, settings, plan.placement).map(target => target.edge), [])
  const nearTop = sourcePlan()
  nearTop.placement = { scale: 1, left: 400, top: 820 }
  assert.deepEqual(wallpaperSourceRiskTargets(nearTop, targets, original, settings, nearTop.placement).map(target => target.edge), ['top'])
  const legacyRiskV1 = wallpaperSettingsSchema.parse({ processing: { sourceInspection: { version: 'risk-guided-v1', edgeMarginPixels: 96 } } })
  assert.deepEqual(wallpaperSourceRiskTargets(plan, targets, original, legacyRiskV1, plan.placement).map(target => target.edge), ['top', 'bottom'])
  const historical = wallpaperSettingsSchema.parse({ processing: { sourceInspectionGrouping: 'balanced-workers-v1' } })
  assert.deepEqual(wallpaperSourceRiskTargets(plan, targets, original, historical, plan.placement), targets)
  assert.deepEqual(wallpaperSourceRiskTargets(plan, targets, original, settings), targets)
})

test('automobiles retain all four sides while distant non-automobile critical parts follow risk proximity under risk-guided-v2', () => {
  const plan = sourcePlan([
    { ...subject, entityId: 'car', safetyClass: 'automobile' },
    { ...subject, entityId: 'fingertips', role: 'critical-part' },
    { ...subject, entityId: 'near-edge-prop', role: 'critical-part', rect: { x: 0.03, y: 0.25, width: 0.2, height: 0.2 } },
    { ...subject, entityId: 'held-ribbon', role: 'supporting' },
    { ...subject, entityId: 'background', role: 'supporting' },
  ])
  plan.actionPartIds = ['held-ribbon']
  const targets: Target[] = [...wallpaperSourceOutlineTargets(plan, true), {
    entityId: 'background', name: subject.name, edge: 'left', rect: subject.rect, inspection: 'source-outline-v1',
  }]
  const selected = wallpaperSourceRiskTargets(plan, targets, original, settings, plan.placement)
  assert.deepEqual(selected.filter(target => target.entityId === 'car').map(target => target.edge), ['left', 'top', 'right', 'bottom'])
  assert.deepEqual(selected.filter(target => target.entityId === 'fingertips').map(target => target.edge), [])
  assert.deepEqual(selected.filter(target => target.entityId === 'near-edge-prop').map(target => target.edge), ['left'])
  assert.deepEqual(selected.filter(target => target.entityId === 'held-ribbon').map(target => target.edge), [])
  assert.ok(selected.every(target => target.entityId !== 'background'))
  const legacyRiskV1 = wallpaperSettingsSchema.parse({ processing: { sourceInspection: { version: 'risk-guided-v1', edgeMarginPixels: 96 } } })
  const legacySelected = wallpaperSourceRiskTargets(plan, targets, original, legacyRiskV1, plan.placement)
  for (const entityId of ['car', 'fingertips', 'held-ribbon']) {
    assert.deepEqual(legacySelected.filter(target => target.entityId === entityId).map(target => target.edge), ['left', 'top', 'right', 'bottom'])
  }
})

test('source contact, explicit uncertainty and true output canvas proximity retain the affected checks', () => {
  const nearSource = sourcePlan([{ ...subject, rect: { ...subject.rect, x: 0.04 } }])
  const selected = (plan: WallpaperPlan) => wallpaperSourceRiskTargets(plan, wallpaperSourceOutlineTargets(plan, true), original, settings, plan.placement).map(target => target.edge)
  assert.deepEqual(selected(nearSource), ['left'])
  const nearCanvas = sourcePlan()
  nearCanvas.placement.left = 1200
  assert.deepEqual(selected(nearCanvas), ['right'])
  nearCanvas.placement.left = 1500
  assert.deepEqual(selected(nearCanvas), ['right'])
  const contact = sourcePlan([{ ...subject, sourceEdges: ['bottom'] }])
  assert.deepEqual(selected(contact), ['bottom'])
  // Under risk-guided-v2, interior framing=uncertain without frame contact skips 4-side checks; visibility=uncertain and cropped framing=uncertain still inspect all 4 sides.
  assert.deepEqual(selected(sourcePlan([{ ...subject, sourceIntent: { framing: 'uncertain', visibility: 'visible', preserve: ['Visible structure.'], relationships: [] } }])), [])
  for (const sourceIntent of [
    { framing: 'uncertain' as const, visibility: 'frame-cropped' as const, preserve: ['Visible structure.'], relationships: [] },
    { framing: 'whole' as const, visibility: 'uncertain' as const, preserve: ['Visible structure.'], relationships: [] },
  ]) assert.deepEqual(selected(sourcePlan([{ ...subject, sourceIntent }])), ['left', 'top', 'right', 'bottom'])
})

test('known source-frame cuts only trigger checks when the subject is near the cropped canvas edge under risk-guided-v2', () => {
  const next = wallpaperSettingsSchema.parse({ ...settings, sourceIntentPolicy: {
    version: 'source-intent-v2', alignment: 'subject-fill-v1', boundaryInspection: 'original-edge-v2',
  } })
  const plan = sourcePlan()
  plan.placement = { left: -100, top: 1200, scale: 2 }
  const targets = wallpaperSourceOutlineTargets(plan, true)
  // Subject sits comfortably inside canvas (projected x=400..1150, y=1700..2450), so distant background crop edges are skipped.
  assert.deepEqual(wallpaperSourceRiskTargets(plan, targets, original, next, plan.placement).map(target => target.edge), [])
  // When the subject approaches the cropped left edge (projected x=50 <= 96), left is checked.
  plan.placement = { left: -450, top: 1200, scale: 2 }
  assert.deepEqual(wallpaperSourceRiskTargets(plan, targets, original, next, plan.placement).map(target => target.edge), ['left'])
  const legacyV1 = wallpaperSettingsSchema.parse({ ...next, processing: { ...next.processing, sourceInspection: { version: 'risk-guided-v1', edgeMarginPixels: 96 } } })
  plan.placement = { left: -100, top: 1200, scale: 2 }
  assert.deepEqual(wallpaperSourceRiskTargets(plan, targets, original, legacyV1, plan.placement).map(target => target.edge), ['left', 'top', 'right', 'bottom'])
})

test('an integral accessory extending beyond a primary retains only the affected lateral measurement', () => {
  for (const [rect, expected] of [
    [{ x: 0.125, y: 0.3, width: 0.25, height: 0.1 }, ['left']],
    [{ x: 0.5, y: 0.3, width: 0.25, height: 0.1 }, ['right']],
    [{ x: 0.25, y: 0.3, width: 0.375, height: 0.1 }, []],
  ] as const) {
    const plan = sourcePlan([{ ...subject, sourceIntent: { framing: 'whole', visibility: 'visible',
      preserve: ['The connected appendage keeps its true visible end.'], relationships: [], visibleAccessoryExtent: rect } }])
    assert.deepEqual(wallpaperSourceRiskTargets(plan, wallpaperSourceOutlineTargets(plan, true), original, settings, plan.placement).map(target => target.edge), expected)
  }
})

test('risk-guided-v2 accepts modest inward outline refinements directly without firing a confirmation round', () => {
  const plan = sourcePlan()
  const topTarget = wallpaperSourceOutlineTargets(plan, true, { source: original, marginPixels: 96 }).find(t => t.edge === 'top')!
  // Moving top inward by 0.08 (from 0.25 to 0.33, within max(0.06, 0.375 * 0.30) = 0.1125) settles immediately without disputes.
  const minor = applyWallpaperSourceOutline(plan, [topTarget], measured([topTarget], 0.33), undefined, 'risk-guided-v2')
  assert.deepEqual(minor.disputes, [])
  assert.deepEqual(minor.unresolved, [])
  assert.ok(Math.abs((minor.plan.objectRoles?.[0]?.rect.y ?? 0) - 0.33) < 1e-6)
  // Moving top inward by 0.14 (exceeding 0.1125) still requests corroboration.
  const large = applyWallpaperSourceOutline(plan, [topTarget], measured([topTarget], 0.39), undefined, 'risk-guided-v2')
  assert.deepEqual(large.disputes.map(d => d.edge), ['top'])
  assert.equal(large.unresolved.length, 1)
})

test('risk-guided partial evidence retains unrequested bounds and does not create an inward confirmation round', () => {
  const plan = sourcePlan(), targets = wallpaperSourceOutlineTargets(plan, true).filter(target => target.edge === 'top')
  const observation = measured(targets, 0.3125)
  const originalObservation = structuredClone(observation)
  const accepted = applyWallpaperSourceOutline(plan, targets, observation, undefined, 'risk-guided-v1')
  assert.deepEqual(accepted.unresolved, [])
  assert.deepEqual(accepted.disputes, [])
  assert.deepEqual(accepted.plan.objectRoles?.[0]?.rect, subject.rect)
  assert.deepEqual(accepted.plan.regions[0]?.rect, subject.rect)
  assert.deepEqual(observation, originalObservation)
  assert.equal(observation.measurements.length, 1)
  const legacy = applyWallpaperSourceOutline(plan, targets, observation)
  assert.deepEqual(legacy.unresolved, targets)
})

test('a measured outward endpoint unions the full-image bounds in both saved representations', () => {
  const plan = sourcePlan(), targets = wallpaperSourceOutlineTargets(plan, true).filter(target => target.edge === 'top')
  const accepted = applyWallpaperSourceOutline(plan, targets, measured(targets, 0.125), undefined, 'risk-guided-v1')
  const expected = { x: 0.25, y: 0.125, width: 0.375, height: 0.5 }
  assert.deepEqual(accepted.plan.objectRoles?.[0]?.rect, expected)
  assert.deepEqual(accepted.plan.regions[0]?.rect, expected)
  assert.deepEqual(accepted.unresolved, [])
  assert.deepEqual(accepted.disputes, [])
  assert.deepEqual(plan.objectRoles?.[0]?.rect, subject.rect)
})

test('requested unknown evidence and newly discovered unreported original truncation remain blocked', () => {
  const plan = sourcePlan(), targets = wallpaperSourceOutlineTargets(plan, true).filter(target => target.edge === 'top')
  const evidence = evidenceFor(targets)
  const result = evidence.schema.parse({ measurements: [{ cropImageVersionId: 'crop-0', edge: 'top',
    status: 'unknown', reason: 'The top of the ear is obscured by a disconnected decoration.' }] })
  const held = applyWallpaperSourceOutline(plan, targets, { bindings: evidence.bindings, measurements: result.measurements }, undefined, 'risk-guided-v1')
  assert.deepEqual(held.plan, plan)
  assert.deepEqual(held.unresolved, targets)
  assert.deepEqual(held.disputes, [])
  const truncated = applyWallpaperSourceOutline(plan, targets, measured(targets, 0), undefined, 'risk-guided-v1')
  assert.deepEqual(truncated.plan, plan)
  assert.deepEqual(truncated.unresolved, targets)
  const declared = sourcePlan([{ ...subject, sourceEdges: ['top'] }])
  const complete = applyWallpaperSourceOutline(declared, targets, measured(targets, 0.125), undefined, 'risk-guided-v1')
  assert.deepEqual(complete.plan.objectRoles?.[0]?.sourceEdges, ['top'])
})

test('risk-guided-v2 tolerates interior near-edge endpoints, clamps overlapping layoutFocus and explains rejections', () => {
  const focused: WallpaperObjectRole = {
    ...subject,
    rect: { x: 0.25, y: 0.25, width: 0.65, height: 0.28 },
    sourceEdges: [],
    sourceIntent: { framing: 'partial', visibility: 'occluded', preserve: ['Visible cluster.'], relationships: [], layoutFocus: { x: 0.3, y: 0.3, width: 0.4, height: 0.2 } },
  }
  const plan = sourcePlan([focused])
  const targets = wallpaperSourceOutlineTargets(plan, true, { source: original, marginPixels: 96 })
  const rightTarget = targets.find(t => t.edge === 'right')!
  const bottomTarget = targets.find(t => t.edge === 'bottom')!
  const subset = [rightTarget, bottomTarget]
  const evidence = evidenceFor(subset)
  const makeCoord = (target: Target, pos: number) => {
    const horizontal = target.edge === 'left' || target.edge === 'right'
    const origin = horizontal ? target.rect.x : target.rect.y, span = horizontal ? target.rect.width : target.rect.height
    return (pos - origin) / span
  }
  const parsed = evidence.schema.parse({ measurements: [
    { cropImageVersionId: 'crop-0', edge: 'right', status: 'measured', coordinate: makeCoord(rightTarget, 0.9903), part: 'Outer petal near frame' },
    { cropImageVersionId: 'crop-1', edge: 'bottom', status: 'measured', coordinate: makeCoord(bottomTarget, 0.478), part: 'Lower rim' },
  ] })
  const corroboration = evidenceFor([bottomTarget])
  const confirmed = corroboration.schema.parse({ measurements: [
    { cropImageVersionId: 'crop-0', edge: 'bottom', status: 'measured', coordinate: makeCoord(bottomTarget, 0.478), part: 'Confirmed lower rim' },
  ] })
  const applied = applyWallpaperSourceOutline(plan, subset, { bindings: evidence.bindings, measurements: parsed.measurements }, { bindings: [{ ...corroboration.bindings[0]!, cropBoundary: 0.478 }], measurements: confirmed.measurements }, 'risk-guided-v2')
  assert.deepEqual(applied.unresolved, [])
  assert.deepEqual(applied.diagnostics, [])
  const nextFocus = applied.plan.objectRoles?.[0]?.sourceIntent?.layoutFocus
  assert.ok(nextFocus)
  assert.ok(Math.abs(nextFocus.y + nextFocus.height - 0.478) < 1e-6)
  const truncated = applyWallpaperSourceOutline(plan, [rightTarget], measured([rightTarget], 1), undefined, 'risk-guided-v2')
  assert.equal(truncated.unresolved.length, 1)
  assert.ok(truncated.diagnostics.some(reason => reason.includes('sourceEdges')))
  assert.deepEqual(truncated.unreportedFrameEdges, [{ entityId: focused.entityId, edge: 'right' }])
})

test('risk-guided-v2 corroborates large outward jumps and sibling-sweeping expansions before accepting bloated outlines', () => {
  const fox: WallpaperObjectRole = {
    ...subject,
    entityId: 'fox',
    name: 'Apricot fox plush',
    rect: { x: 0.02, y: 0.47, width: 0.47, height: 0.285 },
    sourceEdges: [],
  }
  const siblingBar: WallpaperObjectRole = {
    ...subject,
    entityId: 'bar-mid',
    name: 'Middle chocolate bar',
    rect: { x: 0.22, y: 0.45, width: 0.45, height: 0.15 },
    sourceEdges: [],
  }
  const siblingTop: WallpaperObjectRole = {
    ...subject,
    entityId: 'bar-top',
    name: 'Top chocolate bar',
    rect: { x: 0.18, y: 0.28, width: 0.56, height: 0.18 },
    sourceEdges: [],
  }
  const foxPlan = sourcePlan([fox])
  const foxTop = wallpaperSourceOutlineTargets(foxPlan, true, { source: original, marginPixels: 96 }).find(t => t.edge === 'top')!
  const makeMeasured = (target: Target, pos: number) => {
    const horizontal = target.edge === 'left' || target.edge === 'right'
    const origin = horizontal ? target.rect.x : target.rect.y, span = horizontal ? target.rect.width : target.rect.height
    const ev = evidenceFor([target])
    return {
      bindings: ev.bindings,
      measurements: ev.schema.parse({ measurements: [{ cropImageVersionId: 'crop-0', edge: target.edge, status: 'measured', coordinate: (pos - origin) / span, part: 'Measured edge' }] }).measurements,
    }
  }
  // Jumping from y=0.47 up to y=0.106 (absorbing a flower vase behind the plush) triggers corroboration.
  const bloated = makeMeasured(foxTop, 0.106)
  const first = applyWallpaperSourceOutline(foxPlan, [foxTop], bloated, undefined, 'risk-guided-v2')
  assert.deepEqual(first.disputes.map(d => d.edge), ['top'])
  assert.equal(first.unresolved.length, 1)
  const corroborated = makeMeasured(foxTop, 0.472)
  const fixed = applyWallpaperSourceOutline(foxPlan, [foxTop], bloated, { bindings: [{ ...corroborated.bindings[0]!, cropBoundary: 0.106 }], measurements: corroborated.measurements }, 'risk-guided-v2')
  assert.deepEqual(fixed.unresolved, [])
  assert.ok(Math.abs((fixed.plan.objectRoles?.[0]?.rect.y ?? 0) - 0.472) < 1e-6)

  // Sweeping completely across a sibling primary object also triggers corroboration.
  const stackedPlan = sourcePlan([siblingBar, siblingTop])
  const barRight = wallpaperSourceOutlineTargets(stackedPlan, true, { source: original, marginPixels: 96 }).find(t => t.entityId === 'bar-mid' && t.edge === 'right')!
  const swept = makeMeasured(barRight, 0.896)
  const stackedFirst = applyWallpaperSourceOutline(stackedPlan, [barRight], swept, undefined, 'risk-guided-v2')
  assert.deepEqual(stackedFirst.disputes.map(d => `${d.entityId}:${d.edge}`), ['bar-mid:right'])

  // An extreme inward corroboration (>45% axis collapse) retains the prior edge instead of truncating the subject.
  const collapsed = makeMeasured(foxTop, 0.642)
  const collapsedConfirm = makeMeasured(foxTop, 0.642)
  const guarded = applyWallpaperSourceOutline(foxPlan, [foxTop], collapsed, { bindings: [{ ...collapsedConfirm.bindings[0]!, cropBoundary: 0.642 }], measurements: collapsedConfirm.measurements }, 'risk-guided-v2')
  assert.deepEqual(guarded.unresolved, [])
  assert.ok(Math.abs((guarded.plan.objectRoles?.[0]?.rect.y ?? 0) - 0.47) < 1e-6)
})

test('capacity-only grouping follows image slots rather than creating workers to fill concurrency', () => {
  const plan = sourcePlan([subject, { ...subject, entityId: 'second', rect: { x: 0.5, y: 0.375, width: 0.25, height: 0.375 } }])
  const targets = wallpaperSourceOutlineTargets(plan, true)
  const batches = wallpaperSourceEdgeBatches(targets, 9, true, { grouping: 'capacity-only-v2', concurrency: 6 })
  assert.equal(batches.length, 1)
  assert.deepEqual(batches.flatMap(batch => batch.targets), targets)
  const constrained = wallpaperSourceEdgeBatches(targets, 3, false, { grouping: 'capacity-only-v2', concurrency: 6 })
  assert.deepEqual(constrained.map(batch => batch.targets.length), [3, 3, 2])
  for (const batch of [...batches, ...constrained]) for (const [index, target] of batch.targets.entries()) {
    const cropIndex = batch.cropIndexes[index]
    assert.ok(cropIndex !== undefined)
    assert.deepEqual(batch.rects[cropIndex], target.rect)
  }
  const historical = wallpaperSourceEdgeBatches(targets, 9, true, { grouping: 'balanced-workers-v1', concurrency: 6 })
  assert.equal(historical.length, 6)
})
