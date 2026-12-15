import assert from 'node:assert/strict'
import test from 'node:test'
import sharp from 'sharp'
import { wallpaperGeometry, renderWallpaper } from '../src/media/wallpaper-render.ts'
import { wallpaperActualBoundary } from '../src/host/wallpaper-boundary.ts'
import { wallpaperPlanSchema, wallpaperSettingsSchema } from '../src/shared/wallpaper.ts'
import { fitDailyWallpaperPlacement, wallpaperProtectedBounds, fitWallpaperPlacement, WallpaperFramingConflictError } from '../src/shared/wallpaper-geometry.ts'
import { wallpaperPromptBundle, wallpaperPrompts } from '../src/shared/wallpaper-prompts.ts'
import { resolveWallpaperProcessing, wallpaperProcessingSchema } from '../src/shared/wallpaper-policy.ts'

const settings = wallpaperSettingsSchema.parse({})
const plan = (top: number) => wallpaperPlanSchema.parse({ version: 1, imageVersionId: 'source', mode: 'single', subject: 'Visible source', evidence: 'Source pixels', priorities: [], anchors: [], truncations: [], uncertainties: [], regions: ['subject', 'critical'].map(role => ({ name: role, role, rect: { x: 0.1, y: top / 2000, width: 0.1, height: 0.1 } })), placement: { scale: 1, left: 400, top: 0 }, reason: 'Keep protected source content.' })

test('an explicit occluded-source layout focus stays centered while complete source protection remains unchanged', () => {
  const settings = wallpaperSettingsSchema.parse({ processing: resolveWallpaperProcessing(), compositionPolicy: { version: 'category-aware-v2' } })
  const source = { width: 1000, height: 1000 }, rect = { x: 0.2, y: 0.2, width: 0.6, height: 0.6 }, focus = { x: 0.25, y: 0.25, width: 0.2, height: 0.2 }
  const observed = wallpaperPlanSchema.parse({ ...plan(0), regions: [{ entityId: 'bouquet', name: 'Bouquet', role: 'subject', rect }], objectRoles: [{ entityId: 'bouquet', name: 'Bouquet', role: 'primary', evidence: 'The visible flowers define the chosen focus; the remaining connected content is protected.', rect, sourceEdges: [], sourceIntent: { framing: 'partial', visibility: 'occluded', preserve: ['Complete source pixels'], relationships: [], layoutFocus: focus } }] })
  const policy = { version: 'source-intent-v2', minimumSubjectScaleRatio: 0.9, alignment: 'subject-fill-v1', fill: { safeOccupancy: 0.86, minimumRetainedAxis: 0.4, maximumCenterDrift: 0.08, relativeLayout: { minimumRelativeScaleRatio: 0.8, minimumWholeAspectRatio: 0.65 } } } as const
  const before = JSON.stringify(observed)
  const placement = fitWallpaperPlacement(source, observed, settings, 'subject-first-v2', [], policy)
  const width = Math.round(source.width * placement.scale), height = Math.round(source.height * placement.scale)
  assert.ok(Math.abs(placement.left + (focus.x + focus.width / 2) * width - (settings.safe.left + settings.safe.width / 2)) <= 1)
  assert.ok(Math.abs(placement.top + (focus.y + focus.height / 2) * height - (settings.safe.top + settings.safe.height / 2)) <= 1)
  assert.deepEqual(wallpaperGeometry(source, { ...observed, placement }, settings, policy).checks, [])
  assert.equal(JSON.stringify(observed), before)
})

test('planning requests use the complete protected band while legacy planning text remains reconstructable', () => {
  assert.deepEqual(wallpaperProtectedBounds(settings), { top: 1032, clockBottom: 1032, critical: { left: 258, right: 1587, bottom: 2718 }, subject: { left: 192, right: 1653, bottom: 2802 } })
  assert.equal(wallpaperProtectedBounds({ ...settings, topBuffer: 0 }).top, 1032)
  assert.equal(wallpaperPromptBundle().plan.version, 'wallpaper-plan-v6')
  assert.equal(wallpaperPromptBundle().outpaint.version, 'wallpaper-outpaint-v4')
  assert.equal(wallpaperPromptBundle('wallpaper-review-v4', 'wallpaper-plan-v5').outpaint.version, 'wallpaper-outpaint-v3')
  assert.equal(wallpaperPromptBundle('wallpaper-review-v3', 'wallpaper-plan-v2').plan.version, 'wallpaper-plan-v2')
  assert.deepEqual(wallpaperPromptBundle('wallpaper-review-v1', 'wallpaper-plan-v1').plan, { version: 'wallpaper-plan-v1', text: wallpaperPrompts['wallpaper-plan'] })
})

test('the measured upper buffer begins at the safety line and permits its exact lower edge', () => {
  const settings = wallpaperSettingsSchema.parse({ processing: { clockContrast: {} } })
  const source = { width: 1000, height: 2000 }
  assert.ok(wallpaperGeometry(source, plan(1031), settings).checks.includes('clock-overlap:subject'))
  assert.ok(wallpaperGeometry(source, plan(1032), settings).checks.includes('top-buffer-overlap:subject'))
  assert.ok(wallpaperGeometry(source, plan(1063), settings).checks.includes('top-buffer-overlap:critical'))
  assert.deepEqual(wallpaperGeometry(source, plan(1064), settings).checks, [])
  assert.deepEqual(wallpaperGeometry(source, plan(1032), { ...settings, topBuffer: 0 }).checks, [])
})

test('Host placement fits distant and large subjects without dropping annotations or enlarging pixels', () => {
  for (const sample of [
    { source: { width: 3333, height: 5000 }, rect: { x: 0.42, y: 0.5, width: 0.21, height: 0.18 }, outpaint: false },
    { source: { width: 7074, height: 4716 }, rect: { x: 0.1, y: 0.45, width: 0.8, height: 0.4 }, outpaint: true },
    { source: { width: 960, height: 640 }, rect: { x: 0.05, y: 0.3, width: 0.9, height: 0.6 }, outpaint: true },
  ]) {
    const observed = { ...plan(1100), regions: ['subject', 'critical'].map(role => ({ name: role, role, rect: sample.rect })) }
    const next = wallpaperPlanSchema.parse({ ...observed, placement: fitWallpaperPlacement(sample.source, wallpaperPlanSchema.parse(observed), settings) })
    const geometry = wallpaperGeometry(sample.source, next, settings)
    assert.deepEqual(geometry.checks, [])
    assert.equal(geometry.needsOutpaint, sample.outpaint)
    assert.ok(next.placement.scale <= 1 && next.placement.scale > 0)
    assert.deepEqual(next.regions, observed.regions)
    assert.throws(() => wallpaperGeometry(sample.source, { ...next, placement: { ...next.placement, top: -10000 } }, settings))
  }
})

test('the 5393 by 3744 motorcycle fills the safe area while retained legacy horizon protection still constrains it', () => {
  const source = { width: 5393, height: 3744 }
  const observed = wallpaperPlanSchema.parse({ ...plan(1100), anchors: ['Keep the sea horizon continuous across editable background.'], regions: [
    { name: 'complete motorcycle', role: 'subject', rect: { x: 0.11, y: 0.17, width: 0.78, height: 0.79 } },
    { name: 'tank branding', role: 'critical', rect: { x: 0.47, y: 0.42, width: 0.16, height: 0.11 } },
    { name: 'front wheel and brake', role: 'critical', rect: { x: 0.11, y: 0.5, width: 0.28, height: 0.42 } },
    { name: 'rear wheel', role: 'critical', rect: { x: 0.62, y: 0.54, width: 0.27, height: 0.36 } },
    { name: 'handlebar and mirror', role: 'critical', rect: { x: 0.4, y: 0.17, width: 0.28, height: 0.2 } },
  ] })
  const next = { ...observed, placement: fitWallpaperPlacement(source, observed, settings, 'subject-first-v2') }
  const geometry = wallpaperGeometry(source, next, settings)
  assert.deepEqual(geometry.checks, [])
  assert.ok(geometry.regions[0]!.width >= 1300)
  assert.ok(next.placement.scale <= 1)
  assert.deepEqual(next.regions, observed.regions)
  assert.deepEqual(next.anchors, observed.anchors)

  const legacy = wallpaperPlanSchema.parse({ ...observed, regions: [...observed.regions, { name: 'retained full-width horizon', role: 'anchor', rect: { x: 0, y: 0.5, width: 1, height: 0.1 } }] })
  const retained = { ...legacy, placement: fitWallpaperPlacement(source, legacy, settings, 'subject-first-v2') }
  const retainedGeometry = wallpaperGeometry(source, retained, settings)
  assert.deepEqual(retainedGeometry.checks, [])
  assert.deepEqual(retained.regions, legacy.regions)
  assert.equal(retainedGeometry.regions.length, 6)
  assert.ok(retainedGeometry.regions[0]!.width < geometry.regions[0]!.width)
  assert.ok(retainedGeometry.regions[5]!.width <= settings.safe.width)

  const smallSource = { width: 960, height: 666 }
  const small = { ...observed, placement: fitWallpaperPlacement(smallSource, observed, settings, 'subject-first-v2') }
  const smallGeometry = wallpaperGeometry(smallSource, small, settings)
  assert.deepEqual(smallGeometry.checks, [])
  assert.equal(small.placement.scale, 1)
  assert.ok(smallGeometry.width <= smallSource.width && smallGeometry.height <= smallSource.height)
  assert.deepEqual(small.regions, observed.regions)
})

test('an opaque full-canvas source is cropped without requesting background generation', async () => {
  const source = await sharp({ create: { width: 1845, height: 3280, channels: 3, background: '#ac3922' } }).png().toBuffer()
  const result = await renderWallpaper(source, { ...plan(1100), placement: { scale: 1, left: 0, top: 0 } }, settings)
  assert.equal(result.geometry.needsOutpaint, false)
  assert.deepEqual(await sharp(result.image).removeAlpha().raw().toBuffer(), await sharp(source).raw().toBuffer())
})

test('transparent pixels inside a geometrically full source still require background extension', async () => {
  const hole = await sharp({ create: { width: 20, height: 20, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 1 } } }).png().toBuffer()
  const source = await sharp({ create: { width: 1845, height: 3280, channels: 4, background: '#ac3922' } }).composite([{ input: hole, left: 50, top: 50, blend: 'dest-out' }]).png().toBuffer()
  const result = await renderWallpaper(source, { ...plan(1100), placement: { scale: 1, left: 0, top: 0 } }, settings)
  assert.equal(result.geometry.target.width * result.geometry.target.height, 1845 * 3280)
  assert.equal(result.geometry.needsOutpaint, true)
  const alpha = await sharp(result.mask).ensureAlpha().extractChannel('alpha').raw().toBuffer()
  assert.equal(alpha[55 * 1845 + 55], 0)
  assert.equal(alpha[1000 * 1845 + 1000], 255)
})

test('complete generated output replaces the diagnostic seed without restoring any source pixels', async () => {
  const source = await sharp({ create: { width: 1000, height: 2000, channels: 3, background: '#ac3922' } }).png().toBuffer()
  const background = await sharp({ create: { width: 1845, height: 3280, channels: 3, background: '#1933d1' } }).png().toBuffer()
  const placed = { ...plan(1100), placement: { scale: 0.5, left: 500, top: 1100 } }
  const result = await renderWallpaper(source, placed, settings, background)
  const metadata = await sharp(result.image).metadata()
  assert.equal(metadata.width, 1845); assert.equal(metadata.height, 3280)
  const retained = await sharp(result.image).extract({ left: 550, top: 1650, width: 50, height: 100 }).removeAlpha().raw().toBuffer()
  assert.equal(retained.every((value, index) => value === [25, 51, 209][index % 3]), true)
  const outer = await sharp(result.image).extract({ left: 0, top: 0, width: 1, height: 1 }).removeAlpha().raw().toBuffer()
  assert.deepEqual([...outer], [25, 51, 209])
  const alpha = await sharp(result.mask).extractChannel('alpha').raw().toBuffer()
  assert.equal(alpha[1650 * 1845 + 550], 255)
  assert.equal(alpha[1100 * 1845 + 500], 0)
  const edge = await sharp(result.image).extract({ left: 500, top: 1100, width: 1, height: 1 }).removeAlpha().raw().toBuffer()
  assert.deepEqual([...edge], [25, 51, 209])
  assert.equal((await sharp(result.image).stats()).isOpaque, true)
})

test('an edit result with another aspect ratio is rejected before composition', async () => {
  const source = await sharp({ create: { width: 1000, height: 2000, channels: 3, background: '#ac3922' } }).png().toBuffer()
  const background = await sharp({ create: { width: 100, height: 100, channels: 3, background: '#1933d1' } }).png().toBuffer()
  await assert.rejects(renderWallpaper(source, plan(1100), settings, background), /aspect ratio/)
})

test('one-pixel provider rounding maps the whole edit canvas instead of cropping it', async () => {
  const source = await sharp({ create: { width: 1000, height: 2000, channels: 3, background: '#ac3922' } }).png().toBuffer()
  const background = await sharp({ create: { width: 941, height: 1672, channels: 3, background: '#1933d1' } }).png().toBuffer()
  const result = await renderWallpaper(source, plan(1100), settings, background)
  assert.deepEqual(result.generatedSize, { width: 941, height: 1672 })
  assert.deepEqual(await sharp(result.image).extract({ left: 0, top: 0, width: 1, height: 1 }).removeAlpha().raw().toBuffer(), Buffer.from([25, 51, 209]))
})

test('historical context masks remain inspectable but cannot produce pasted output', async () => {
  const source = await sharp({ create: { width: 1000, height: 2000, channels: 3, background: '#ac3922' } }).png().toBuffer()
  const background = await sharp({ create: { width: 941, height: 1672, channels: 3, background: '#1933d1' } }).png().toBuffer()
  for (const mode of ['source-edge-v1', 'protected-context-v1', 'protected-context-v2'] as const) {
    const seed = await renderWallpaper(source, plan(1100), settings, undefined, mode)
    assert.deepEqual({ width: (await sharp(seed.mask).metadata()).width, height: (await sharp(seed.mask).metadata()).height }, { width: 1845, height: 3280 })
    await assert.rejects(renderWallpaper(source, plan(1100), settings, background, mode), /overlays are disabled/)
  }
  assert.equal(wallpaperSettingsSchema.safeParse({ backgroundContextPixels: -1 }).success, false)
  assert.equal(wallpaperSettingsSchema.safeParse({ backgroundContextPixels: 513 }).success, false)
})

test('historical subject-context diagnostic masks distinguish healthy source and editable distant background', async () => {
  const source = await sharp({ create: { width: 1000, height: 2000, channels: 3, background: '#ac3922' } }).png().toBuffer()
  const original = await renderWallpaper(source, plan(1100), settings, undefined, 'source-edge-v1')
  const result = await renderWallpaper(source, plan(1100), settings, undefined, 'protected-context-v2')
  const priorAlpha = await sharp(original.mask).extractChannel('alpha').raw().toBuffer(), alpha = await sharp(result.mask).extractChannel('alpha').raw().toBuffer()
  assert.equal(priorAlpha[500 * 1845 + 1000], 255)
  assert.equal(alpha[500 * 1845 + 1000], 0)
  assert.equal(alpha[1150 * 1845 + 550], 255)
  assert.equal(alpha[1150 * 1845 + 700], 255)
  assert.equal(alpha[1150 * 1845 + 800], 0)
})

test('horizontal placement balances wide margins for off-center subjects while snapping flush only when slack is modest', () => {
  const catSettings = wallpaperSettingsSchema.parse({
    processing: resolveWallpaperProcessing(undefined, 'native', 'direct-crop-v1'),
    compositionPolicy: { version: 'category-aware-v2', generalFillRatio: 0.92 },
    sourceIntentPolicy: { version: 'source-intent-v2', alignment: 'subject-fill-v1', wholeSubjectSafety: 'extrema-v3', fill: { relativeLayout: {} } },
  })
  const source = { width: 1845, height: 3280 }
  const visible = { framing: 'whole' as const, visibility: 'visible' as const, preserve: ['Keep subject intact.'], relationships: [] }
  const observed = wallpaperPlanSchema.parse({
    ...plan(0),
    composition: { fillRatio: 0.78, reason: 'Tall foreground glass.' },
    regions: [{ entityId: 'glass', name: 'Milkshake glass', role: 'subject', safetyClass: 'general', rect: { x: 0.42, y: 0.073, width: 0.52, height: 0.812 } }],
    objectRoles: [
      { entityId: 'glass', name: 'Milkshake glass', role: 'primary', safetyClass: 'general', evidence: 'Complete glass.', rect: { x: 0.42, y: 0.073, width: 0.52, height: 0.812 }, sourceEdges: [], sourceIntent: visible },
      { entityId: 'tulle', name: 'Corner tulle', role: 'supporting', safetyClass: 'general', evidence: 'Cropped on left frame.', rect: { x: 0, y: 0.8, width: 0.44, height: 0.2 }, sourceEdges: ['left', 'bottom'], sourceIntent: { ...visible, visibility: 'frame-cropped' } },
    ],
  })
  const placement = fitWallpaperPlacement(source, observed, catSettings, 'subject-first-v2', [], catSettings.sourceIntentPolicy)
  const geometry = wallpaperGeometry(source, { ...observed, placement }, catSettings, catSettings.sourceIntentPolicy)
  assert.deepEqual(geometry.checks, [])
  assert.ok(placement.scale > 0.64, 'Default direct-crop uses category-aware-v2 scale instead of fixed-safe double shrink')
  assert.ok(placement.left >= 200, 'Wide horizontal slack must stay balanced instead of shoving the photo flush to left=0')
  const rightGap = catSettings.width - (placement.left + geometry.width)
  assert.ok(rightGap < 420, 'Balancing prevents a cavernous asymmetric right void')
  const widerObserved = wallpaperPlanSchema.parse({
    ...observed,
    composition: { fillRatio: 0.74, reason: 'Moderate goblet.' },
    regions: [{ entityId: 'glass', name: 'Goblet', role: 'subject', safetyClass: 'general', rect: { x: 0.455, y: 0.204, width: 0.436, height: 0.529 } }],
    objectRoles: [
      { entityId: 'glass', name: 'Goblet', role: 'primary', safetyClass: 'general', evidence: 'Complete goblet.', rect: { x: 0.455, y: 0.204, width: 0.436, height: 0.529 }, sourceEdges: [], sourceIntent: visible },
      { entityId: 'vase', name: 'Left vase', role: 'supporting', safetyClass: 'general', evidence: 'Cropped on left frame.', rect: { x: 0, y: 0.3, width: 0.35, height: 0.5 }, sourceEdges: ['left'], sourceIntent: { ...visible, visibility: 'frame-cropped' } },
    ],
  })
  const widerPlacement = fitWallpaperPlacement(source, widerObserved, catSettings, 'subject-first-v2', [], catSettings.sourceIntentPolicy)
  assert.equal(widerPlacement.left, 0, 'Modest horizontal slack still snaps flush to a single left-cropped supporting prop')
})

test('category-aware-v2 vertical placement adds a top generation cushion when bottom slack is available', () => {
  const catSettings = wallpaperSettingsSchema.parse({
    processing: resolveWallpaperProcessing(undefined, 'native', 'direct-crop-v1'),
    compositionPolicy: { version: 'category-aware-v2', generalFillRatio: 0.92 },
    sourceIntentPolicy: { version: 'source-intent-v2', alignment: 'subject-fill-v1', wholeSubjectSafety: 'extrema-v3', fill: { relativeLayout: {} } },
  })
  const source = { width: 1845, height: 3280 }
  const visible = { framing: 'whole' as const, visibility: 'visible' as const, preserve: ['Keep subject intact.'], relationships: [] }
  const tallBag = wallpaperPlanSchema.parse({
    ...plan(0),
    composition: { fillRatio: 0.85, reason: 'Tall foreground handbag.' },
    regions: [{ entityId: 'bag', name: 'Handbag', role: 'subject', safetyClass: 'general', rect: { x: 0.25, y: 0.20, width: 0.50, height: 0.605 } }],
    objectRoles: [{ entityId: 'bag', name: 'Handbag', role: 'primary', safetyClass: 'general', evidence: 'Complete handbag.', rect: { x: 0.25, y: 0.20, width: 0.50, height: 0.605 }, sourceEdges: [], sourceIntent: visible }],
  })
  const placement = fitWallpaperPlacement(source, tallBag, catSettings, 'subject-first-v2', [], catSettings.sourceIntentPolicy)
  const geometry = wallpaperGeometry(source, { ...tallBag, placement }, catSettings, catSettings.sourceIntentPolicy)
  assert.deepEqual(geometry.checks, [])
  const bagTop = geometry.regions[0]?.top ?? 0
  assert.ok(bagTop >= catSettings.safe.top + 48, `Expected >= 48px top safety inset even at max vertical scale, got ${bagTop - catSettings.safe.top}`)
  const slackBag = wallpaperPlanSchema.parse({ ...tallBag, composition: { fillRatio: 0.72, reason: 'Moderate handbag with vertical slack.' } })
  const slackPlacement = fitWallpaperPlacement(source, slackBag, catSettings, 'subject-first-v2', [], catSettings.sourceIntentPolicy)
  const slackGeometry = wallpaperGeometry(source, { ...slackBag, placement: slackPlacement }, catSettings, catSettings.sourceIntentPolicy)
  assert.deepEqual(slackGeometry.checks, [])
  const slackTop = slackGeometry.regions[0]?.top ?? 0
  assert.ok(slackTop >= catSettings.safe.top + 90, `Expected >= 90px top generation cushion when bottom slack is available, got ${slackTop - catSettings.safe.top}`)
})

test('bottom frame-contact general subjects fit without inset conflict while bottom-cropped automobiles still conflict', () => {
  const catSettings = wallpaperSettingsSchema.parse({
    processing: resolveWallpaperProcessing(undefined, 'native', 'direct-crop-v1'),
    compositionPolicy: { version: 'category-aware-v2', generalFillRatio: 0.92 },
    sourceIntentPolicy: { version: 'source-intent-v2', alignment: 'subject-fill-v1', wholeSubjectSafety: 'extrema-v3', peripheralFrameAdaptation: 'verified-v4', fill: { relativeLayout: {} } },
  })
  const source = { width: 1000, height: 1500 }
  const cropped = { framing: 'partial' as const, visibility: 'frame-cropped' as const, preserve: ['Keep subject intact.'], relationships: [] }
  const portrait = wallpaperPlanSchema.parse({
    ...plan(0),
    regions: [{ entityId: 'person', name: 'Speaker', role: 'subject', safetyClass: 'general', rect: { x: 0.145, y: 0.256, width: 0.685, height: 0.744 } }],
    objectRoles: [{ entityId: 'person', name: 'Speaker', role: 'primary', safetyClass: 'general', evidence: 'Half-body portrait touching bottom frame.', rect: { x: 0.145, y: 0.256, width: 0.685, height: 0.744 }, sourceEdges: ['bottom'], sourceIntent: cropped }],
  })
  const placement = fitWallpaperPlacement(source, portrait, catSettings, 'subject-first-v2', [], catSettings.sourceIntentPolicy)
  assert.equal(placement.top + Math.round(source.height * placement.scale), catSettings.height)
  assert.deepEqual(wallpaperGeometry(source, { ...portrait, placement }, catSettings, catSettings.sourceIntentPolicy).checks, [])

  const car = wallpaperPlanSchema.parse({
    ...portrait,
    regions: [{ entityId: 'car', name: 'Sedan', role: 'subject', safetyClass: 'automobile', rect: { x: 0.145, y: 0.256, width: 0.685, height: 0.744 } }],
    objectRoles: [{ entityId: 'car', name: 'Sedan', role: 'primary', safetyClass: 'automobile', evidence: 'Car touching bottom frame.', rect: { x: 0.145, y: 0.256, width: 0.685, height: 0.744 }, sourceEdges: ['bottom'], sourceIntent: cropped }],
  })
  assert.throws(() => fitWallpaperPlacement(source, car, catSettings, 'subject-first-v2', [], catSettings.sourceIntentPolicy), WallpaperFramingConflictError)
})

test('top foliage-tip continuation reserves extra top clearance below the clock and falls back cleanly when vertical room is tight', () => {
  const catSettings = wallpaperSettingsSchema.parse({
    processing: resolveWallpaperProcessing(undefined, 'native', 'direct-crop-v1'),
    repairPolicy: {},
    sourceFrameRepair: { enabled: true, marginPixels: 128 },
    compositionPolicy: { version: 'category-aware-v2', generalFillRatio: 0.92 },
    sourceIntentPolicy: { version: 'source-intent-v2', alignment: 'subject-fill-v1', wholeSubjectSafety: 'extrema-v3', peripheralFrameAdaptation: 'verified-v4', fill: { relativeLayout: {} } },
  })
  const bounds = wallpaperProtectedBounds(catSettings)
  const cropped = { framing: 'partial' as const, visibility: 'frame-cropped' as const, preserve: ['Keep rose bouquet intact.'], relationships: [] }
  const bouquet = wallpaperPlanSchema.parse({
    ...plan(0),
    regions: [{ entityId: 'bouquet', name: 'Rose bouquet', role: 'subject', safetyClass: 'general', rect: { x: 0.25, y: 0, width: 0.75, height: 0.65 } }],
    objectRoles: [{ entityId: 'bouquet', name: 'Rose bouquet', role: 'primary', safetyClass: 'general', evidence: 'Upper leaves touch top and right edges.', rect: { x: 0.25, y: 0, width: 0.75, height: 0.65 }, sourceEdges: ['top', 'right'], sourceIntent: cropped }],
  })
  const adaptations = [
    { entityId: 'bouquet', edge: 'top' as const, detail: 'foliage-tip' as const, reason: 'Leaf tips can taper cleanly.' },
    { entityId: 'bouquet', edge: 'right' as const, detail: 'foliage-tip' as const, reason: 'Right edge petals can finish cleanly.' },
  ]
  const placement = fitWallpaperPlacement({ width: 1200, height: 1500 }, bouquet, catSettings, 'subject-first-v2', [], catSettings.sourceIntentPolicy, adaptations)
  assert.ok(placement.top >= bounds.top + 256, `Expected >= 256px top clearance for top foliage-tip continuation, got ${placement.top - bounds.top}`)
  assert.deepEqual(wallpaperGeometry({ width: 1200, height: 1500 }, { ...bouquet, placement }, catSettings, catSettings.sourceIntentPolicy).checks, [])

  const tightBouquet = wallpaperPlanSchema.parse({
    ...bouquet,
    regions: [{ entityId: 'bouquet', name: 'Tall stems', role: 'subject', safetyClass: 'general', rect: { x: 0, y: 0, width: 1, height: 1 } }],
    objectRoles: [{ entityId: 'bouquet', name: 'Tall stems', role: 'primary', safetyClass: 'general', evidence: 'Stems span full frame while top leaf tips can finish.', rect: { x: 0, y: 0, width: 1, height: 1 }, sourceEdges: ['left', 'right', 'top', 'bottom'], sourceIntent: cropped }],
  })
  const tightPlacement = fitWallpaperPlacement({ width: 1845, height: 2080 }, tightBouquet, catSettings, 'subject-first-v2', [], catSettings.sourceIntentPolicy, [adaptations[0]!])
  assert.ok(tightPlacement.top >= bounds.top + 128 && tightPlacement.top < bounds.top + 256, `Expected standard 128..255px top clearance on tight fallback, got ${tightPlacement.top - bounds.top}`)
  assert.deepEqual(wallpaperGeometry({ width: 1845, height: 2080 }, { ...tightBouquet, placement: tightPlacement }, catSettings, catSettings.sourceIntentPolicy).checks, [])

  // Regression: top foliage-tip released bouquet with 44% empty desk at bottom must fill canvas width instead of shrinking to a ~0.43 postage stamp.
  const roseSource = { width: 2120, height: 3180 }
  const rosePlan = wallpaperPlanSchema.parse({
    ...plan(0),
    composition: { fillRatio: 0.73, reason: 'Orange rose bouquet over wooden desk.' },
    regions: [{ entityId: 'rose-bouquet', name: '橙色玫瑰花束', role: 'subject', safetyClass: 'general', rect: { x: 0.0776, y: 0, width: 0.9034, height: 0.56 } }],
    objectRoles: [
      { entityId: 'rose-bouquet', name: '橙色玫瑰花束', role: 'primary', safetyClass: 'general', evidence: 'Upper leaves touch top edge.', rect: { x: 0.0776, y: 0, width: 0.9034, height: 0.56 }, sourceEdges: ['top'], sourceIntent: { ...cropped, layoutFocus: { x: 0.26, y: 0.2, width: 0.63, height: 0.36 } } },
      { entityId: 'pearl-necklace', name: '珍珠项链', role: 'supporting', safetyClass: 'general', evidence: 'Necklace sits under roses.', rect: { x: 0.18, y: 0.36, width: 0.66, height: 0.19 }, sourceEdges: [], sourceIntent: { framing: 'whole', visibility: 'occluded', preserve: ['Keep pearls intact.'], relationships: [] } },
    ],
  })
  const roseAdaptations = [{ entityId: 'rose-bouquet', edge: 'top' as const, detail: 'foliage-tip' as const, reason: 'Top leaves can taper cleanly.' }]
  const rosePlacement = fitWallpaperPlacement(roseSource, rosePlan, catSettings, 'subject-first-v2', [], catSettings.sourceIntentPolicy, roseAdaptations)
  const roseGeometry = wallpaperGeometry(roseSource, { ...rosePlan, placement: rosePlacement }, catSettings, catSettings.sourceIntentPolicy)
  assert.deepEqual(roseGeometry.checks, [])
  assert.ok(rosePlacement.scale >= 0.68, `Expected >= 0.68 scale so bouquet fills safe width instead of postage-stamp shrink, got ${rosePlacement.scale.toFixed(3)}`)
  assert.ok(roseGeometry.width >= 1440, `Expected >= 1440px source width, got ${roseGeometry.width}`)
  assert.ok(rosePlacement.top >= bounds.top + 256, `Expected >= 256px top foliage clearance, got ${rosePlacement.top - bounds.top}`)
})

test('daily crop preserves full 9:16 composition when subject sits within safe area and flexible side/bottom margin', () => {
  const dailySettings = wallpaperSettingsSchema.parse({
    processing: wallpaperProcessingSchema.parse({ acceptance: { version: 'daily-v1' }, layoutInsetPixels: 16 }),
  })
  const astronaut = wallpaperPlanSchema.parse({
    ...plan(0),
    regions: [{ name: 'Astronaut', role: 'subject', rect: { x: 0.65, y: 0.52, width: 0.228, height: 0.253 } }],
  })
  const source = { width: 1845, height: 3280 }
  const placement = fitDailyWallpaperPlacement(source, astronaut, dailySettings)
  assert.deepEqual(placement, { scale: 1, left: 0, top: 0 })
  const geometry = wallpaperGeometry(source, { ...astronaut, placement }, dailySettings)
  assert.deepEqual(geometry.checks, [])
  assert.equal(geometry.needsOutpaint, false)
  assert.deepEqual(geometry.warnings, ['daily-safe-margin:Astronaut'])
})

test('daily crop allows upscaling smaller 9:16 originals, pans landscape pure crops, and falls back to outpaint when subject enters the top clock zone', async () => {
  const dailySettings = wallpaperSettingsSchema.parse({
    processing: wallpaperProcessingSchema.parse({ acceptance: { version: 'daily-v1' }, layoutInsetPixels: 16 }),
  })
  const smallSource = { width: 1080, height: 1920 }
  const smallSubject = wallpaperPlanSchema.parse({
    ...plan(0),
    regions: [{ name: 'Subject', role: 'subject', rect: { x: 0.25, y: 0.4, width: 0.5, height: 0.35 } }],
  })
  const smallPlacement = fitDailyWallpaperPlacement(smallSource, smallSubject, dailySettings)
  const smallGeometry = wallpaperGeometry(smallSource, { ...smallSubject, placement: smallPlacement }, dailySettings)
  assert.deepEqual(smallGeometry.checks, [])
  assert.equal(smallGeometry.needsOutpaint, false)
  const smallBytes = await sharp({ create: { width: 1080, height: 1920, channels: 3, background: '#224466' } }).png().toBuffer()
  const renderedSmall = await renderWallpaper(smallBytes, { ...smallSubject, placement: smallPlacement }, dailySettings)
  assert.equal(renderedSmall.geometry.needsOutpaint, false)
  const renderedMeta = await sharp(renderedSmall.image).metadata()
  assert.equal(renderedMeta.width, 1845)
  assert.equal(renderedMeta.height, 3280)

  const wideSource = { width: 3840, height: 2160 }
  const offCenterSubject = wallpaperPlanSchema.parse({
    ...plan(0),
    regions: [{ name: 'Tower', role: 'subject', rect: { x: 0.68, y: 0.42, width: 0.14, height: 0.35 } }],
  })
  const widePlacement = fitDailyWallpaperPlacement(wideSource, offCenterSubject, dailySettings)
  const wideGeometry = wallpaperGeometry(wideSource, { ...offCenterSubject, placement: widePlacement }, dailySettings)
  assert.deepEqual(wideGeometry.checks, [])
  assert.equal(wideGeometry.needsOutpaint, false)

  const topClockSubject = wallpaperPlanSchema.parse({
    ...plan(0),
    regions: [{ name: 'Portrait', role: 'subject', rect: { x: 0.28, y: 0.06, width: 0.44, height: 0.45 } }],
  })
  const outpaintPlacement = fitDailyWallpaperPlacement({ width: 1845, height: 3280 }, topClockSubject, dailySettings)
  const outpaintGeometry = wallpaperGeometry({ width: 1845, height: 3280 }, { ...topClockSubject, placement: outpaintPlacement }, dailySettings)
  assert.deepEqual(outpaintGeometry.checks, [])
  assert.equal(outpaintGeometry.needsOutpaint, true)
  assert.ok(outpaintGeometry.regions[0]!.top >= dailySettings.safe.top)
})

test('daily review boundary accepts clean outpainted hero with oversized backdrop and bottom terrain while keeping OPPO review strict', () => {
  const dailySettings = wallpaperSettingsSchema.parse({
    processing: wallpaperProcessingSchema.parse({ acceptance: { version: 'daily-v1' }, layoutInsetPixels: 16 }),
  })
  const oppoSettings = wallpaperSettingsSchema.parse({
    processing: resolveWallpaperProcessing(undefined, 'native', 'direct-crop-v1'),
    compositionPolicy: { version: 'category-aware-v2', generalFillRatio: 0.92 },
  })
  const strictSettings = wallpaperSettingsSchema.parse({
    processing: wallpaperProcessingSchema.parse({ acceptance: { version: 'strict-v1' } }),
  })
  const layout = {
    imageVersionId: 'outpainted-astronaut',
    regions: [
      { name: '宇航员', role: 'subject' as const, scope: 'core' as const, rect: { x: 0.60, y: 0.65, width: 0.16, height: 0.15 } },
      { name: '巨型环形空间站', role: 'subject' as const, scope: 'core' as const, rect: { x: 0.21, y: 787 / 3280, width: 0.71, height: 0.40 } },
      { name: '巨型环形空间站', role: 'subject' as const, scope: 'peripheral' as const, rect: { x: 0.21, y: 787 / 3280, width: 0.674, height: 0.40 } },
      { name: '前景红色岩脊', role: 'subject' as const, scope: 'core' as const, rect: { x: 0.036, y: 0.78, width: 0.928, height: 0.21 } },
    ],
  }

  const dailyClean = wallpaperActualBoundary(layout, 'group', dailySettings, undefined, undefined, true)
  assert.deepEqual(dailyClean.hard, [])
  assert.ok(dailyClean.warnings.includes('daily-terrain-ignored:前景红色岩脊'))
  assert.ok(dailyClean.warnings.includes('daily-review-margin:巨型环形空间站'))

  const dailyClockBlocked = wallpaperActualBoundary({
    imageVersionId: 'clock-blocked',
    regions: [{ name: '宇航员', role: 'subject', scope: 'core', rect: { x: 0.35, y: 0.15, width: 0.25, height: 0.3 } }],
  }, 'single', dailySettings, undefined, undefined, true)
  assert.ok(dailyClockBlocked.hard.includes('safe-top-overlap:宇航员'))

  const oppoResult = wallpaperActualBoundary(layout, 'group', oppoSettings, undefined, undefined, true)
  assert.ok(oppoResult.hard.includes('safe-top-overlap:巨型环形空间站'), 'OPPO practical-v2 review must stay strictly separated from daily tolerance')

  const strictResult = wallpaperActualBoundary(layout, 'group', strictSettings, undefined, undefined, true)
  assert.ok(strictResult.hard.length > 0, 'OPPO/legacy strict-v1 review must stay strictly separated from daily tolerance')
})
