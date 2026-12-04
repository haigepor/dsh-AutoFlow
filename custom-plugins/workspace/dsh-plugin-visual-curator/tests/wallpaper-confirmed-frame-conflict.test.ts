/** Confirmed contact conflicts stop early while uncertain layout estimates still receive native outline inspection. */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { wallpaperConfirmedFrameConflict } from '../src/host/wallpaper-confirmed-frame-conflict.ts'
import { wallpaperFramingInspectionSchema } from '../src/shared/wallpaper-framing.ts'
import { fitWallpaperPlacement, wallpaperFrameSafetyConflict, WallpaperFramingConflictError } from '../src/shared/wallpaper-geometry.ts'
import { resolveWallpaperProcessing } from '../src/shared/wallpaper-policy.ts'
import { wallpaperFramingObservationSchema, wallpaperSettingsSchema, type WallpaperFramingDiagnostics, type WallpaperFramingObservation } from '../src/shared/wallpaper.ts'

const source = { width: 1024, height: 1536 }
const sourceIntentPolicy = {
  version: 'source-intent-v2', minimumSubjectScaleRatio: 0.9, alignment: 'subject-fill-v1', outlineVerification: 'native-crops-v1',
  fill: { safeOccupancy: 0.86, minimumRetainedAxis: 0.4, maximumCenterDrift: 0.08 },
}
const settings = wallpaperSettingsSchema.parse({ processing: resolveWallpaperProcessing(), sourceIntentPolicy, compositionPolicy: { version: 'category-aware-v2' } })
const legacyStrictSettings = wallpaperSettingsSchema.parse({ ...settings, compositionPolicy: undefined })

function portrait(focusLeft: number): WallpaperFramingObservation {
  const whole = { framing: 'whole', visibility: 'visible', preserve: ['Retain all source-visible parts.'], relationships: [] }
  const objects = [
    { entityId: 'woman', name: 'Woman', role: 'primary', safetyClass: 'general', evidence: 'The left sleeve and lower body meet the original frame.', rect: { x: 0, y: 0.06, width: 0.87, height: 0.94 }, sourceEdges: ['left', 'bottom'], sourceIntent: { ...whole, framing: 'partial', visibility: 'frame-cropped', layoutFocus: { x: focusLeft, y: 0.07, width: 0.8 - focusLeft, height: 0.5 } } },
    { entityId: 'violin', name: 'Violin', role: 'primary', safetyClass: 'general', evidence: 'The complete violin is inside the source.', rect: { x: 0.375, y: 0.235, width: 0.6, height: 0.21 }, sourceEdges: [], sourceIntent: whole },
    { entityId: 'bow', name: 'Bow', role: 'critical-part', safetyClass: 'general', evidence: 'Both bow endpoints are visible.', rect: { x: 0.25, y: 0.08, width: 0.56, height: 0.58 }, sourceEdges: [], sourceIntent: whole },
  ]
  return wallpaperFramingObservationSchema.parse({ version: 1, imageVersionId: 'portrait', mode: 'group', subject: 'Woman with violin and bow', evidence: 'Source contacts are independent of the initial estimated focus.', priorities: [], anchors: [], truncations: [], uncertainties: [], objectRoles: objects, regions: objects.map(object => ({ entityId: object.entityId, name: object.name, role: object.role === 'primary' ? 'subject' : 'critical', rect: object.rect })), sourceMedium: 'painting', reason: 'Preserve all visible source content.', editPrompt: 'Extend only the background while retaining the source-visible subjects.' })
}

function car(): WallpaperFramingObservation {
  const rect = { x: 0, y: 0.2, width: 0.8, height: 0.5 }
  return wallpaperFramingObservationSchema.parse({ ...portrait(0.05), imageVersionId: 'car', mode: 'single', sourceMedium: 'photograph',
    objectRoles: [{ entityId: 'car', name: 'Car', role: 'primary', safetyClass: 'automobile', evidence: 'The left bumper is cut at the original frame.', rect, sourceEdges: ['left'], sourceIntent: { framing: 'whole', visibility: 'frame-cropped', preserve: ['Keep every visible car pixel.'], relationships: [] } }],
    regions: [{ entityId: 'car', name: 'Car', role: 'subject', safetyClass: 'automobile', rect }],
  })
}

function inspected(observation: WallpaperFramingObservation, kind: 'keep-contact' | 'uncertain' = 'keep-contact') {
  return wallpaperFramingInspectionSchema(observation, ['native'], 'verified-v4', [{ imageVersionId: 'native', sourceRect: { x: 0, y: 0, width: 1, height: 1 } }]).parse({
    version: 'wallpaper-source-framing-v1', imageVersionId: observation.imageVersionId, result: 'confirmed', reason: 'Compared the source-frame contacts with the admitted native crop.',
    findings: observation.objectRoles.map(object => ({ entityId: object.entityId, rect: object.rect, sourceEdges: object.sourceEdges, ...(object.sourceIntent.layoutFocus ? { layoutFocus: object.sourceIntent.layoutFocus } : {}), evidenceImageVersionIds: ['native'], reason: 'The visible edge remains connected to the source frame.', frameEdgeAssessments: object.sourceEdges.map(edge => ({ edge, kind })) })),
  }).findings
}

function unclassifiedInspection(observation: WallpaperFramingObservation) {
  return wallpaperFramingInspectionSchema(observation, ['native']).parse({
    version: 'wallpaper-source-framing-v1', imageVersionId: observation.imageVersionId, result: 'confirmed', reason: 'Compared the true original frame with the native source view.',
    findings: observation.objectRoles.map(object => ({ entityId: object.entityId, rect: object.rect, sourceEdges: object.sourceEdges, ...(object.sourceIntent.layoutFocus ? { layoutFocus: object.sourceIntent.layoutFocus } : {}), evidenceImageVersionIds: ['native'], reason: 'The visible source remains connected at the reported frame edge.' })),
  }).findings
}

test('legacy strict fitting can resolve scale-dependent failure with a focus correction without changing any frame contact', () => {
  for (const focusLeft of [0, 0.01]) {
    const observed = portrait(focusLeft)
    assert.throws(() => fitWallpaperPlacement(source, observed, legacyStrictSettings, 'subject-first-v2', [], legacyStrictSettings.sourceIntentPolicy), error => {
      assert.ok(error instanceof WallpaperFramingConflictError)
      assert.ok(error.diagnostics.limits.some(limit => limit.kind === (focusLeft ? 'minimum' : 'offset')))
      assert.equal(wallpaperConfirmedFrameConflict(error.diagnostics, observed, inspected(observed), undefined, legacyStrictSettings), false)
      return true
    })
  }
  assert.doesNotThrow(() => fitWallpaperPlacement(source, portrait(0.2), legacyStrictSettings, 'subject-first-v2', [], legacyStrictSettings.sourceIntentPolicy))
  for (const focusLeft of [0, 0.01, 0.05]) {
    const current = fitWallpaperPlacement(source, portrait(focusLeft), settings, 'subject-first-v2', [], settings.sourceIntentPolicy)
    assert.equal(current.left, 0)
    assert.equal(current.top + Math.round(source.height * current.scale), settings.height)
  }
})

test('legacy strict local-extrema fitting detects a partial contact conflict independently of the estimated focus', () => {
  const wholeSettings = wallpaperSettingsSchema.parse({ ...legacyStrictSettings, sourceIntentPolicy: { ...sourceIntentPolicy, wholeSubjectSafety: 'extrema-v3' } })
  for (const focusLeft of [0, 0.01, 0.05, 0.2]) {
    const observed = portrait(focusLeft)
    assert.throws(() => fitWallpaperPlacement(source, observed, wholeSettings, 'subject-first-v2', [], wholeSettings.sourceIntentPolicy), error => {
      assert.ok(error instanceof WallpaperFramingConflictError)
      assert.equal(wallpaperConfirmedFrameConflict(error.diagnostics, observed, inspected(observed), undefined, wholeSettings), true)
      assert.equal(wallpaperConfirmedFrameConflict(error.diagnostics, observed, inspected(observed)), false)
      return true
    })
  }
})

test('a real automobile frame-to-safe offset contradiction stops after confirmed native inspection', () => {
  const observed = car()
  const wholeSettings = wallpaperSettingsSchema.parse({ ...settings, sourceIntentPolicy: { ...sourceIntentPolicy, wholeSubjectSafety: 'extrema-v3' } })
  assert.throws(() => fitWallpaperPlacement(source, observed, wholeSettings, 'subject-first-v2', [], wholeSettings.sourceIntentPolicy), error => {
    assert.ok(error instanceof WallpaperFramingConflictError)
    assert.equal(wallpaperConfirmedFrameConflict(error.diagnostics, observed, inspected(observed)), true)
    assert.equal(wallpaperConfirmedFrameConflict(error.diagnostics, observed, inspected(observed, 'uncertain')), false)
    assert.equal(wallpaperConfirmedFrameConflict(error.diagnostics, observed, inspected(observed), [{ entityId: 'car', edge: 'left' }]), false)
    return true
  })
})

test('category-aware framing reports only hard safety conflicts for a top-and-right cropped general subject', () => {
  const wholeSettings = wallpaperSettingsSchema.parse({ ...settings, sourceIntentPolicy: { ...sourceIntentPolicy, wholeSubjectSafety: 'extrema-v3' } })
  const observation = wallpaperFramingObservationSchema.parse({ ...car(),
    objectRoles: car().objectRoles.map(object => ({ ...object, safetyClass: 'general', sourceEdges: ['top', 'right'] })),
  })
  const conflict = wallpaperFrameSafetyConflict(observation, wholeSettings, wholeSettings.sourceIntentPolicy)
  assert.ok(conflict)
  assert.deepEqual(conflict.limits.map(limit => limit.upper?.edge), ['top'])
  assert.ok(wallpaperFrameSafetyConflict(car(), wholeSettings, wholeSettings.sourceIntentPolicy)?.limits.some(limit => limit.upper?.edge === 'left'))
  assert.equal(wallpaperFrameSafetyConflict({ ...observation, objectRoles: observation.objectRoles.map(object => ({ ...object, sourceEdges: ['right'] })) }, wholeSettings, wholeSettings.sourceIntentPolicy), undefined)
})

test('only a same-edge offset supported by the same unambiguous entity can stop early', () => {
  const original = portrait(0.05), observed = { ...original, objectRoles: [...car().objectRoles, ...original.objectRoles] }, findings = inspected(observed)
  const diagnostics: WallpaperFramingDiagnostics = { version: 'source-framing-conflict-v1', edges: ['left', 'bottom'], minimumScale: 0,
    limits: [{ axis: 'horizontal', kind: 'offset', lower: { kind: 'frame', edge: 'left' }, upper: { kind: 'safe', edge: 'left', name: 'Car' } }],
  }
  const limit = diagnostics.limits[0]
  assert.ok(limit)
  assert.equal(wallpaperConfirmedFrameConflict(diagnostics, observed, findings), true)
  assert.equal(wallpaperConfirmedFrameConflict({ ...diagnostics, limits: [{ ...limit, lower: limit.upper, upper: limit.lower }] }, observed, findings), true)
  for (const kind of ['minimum', 'maximum', 'rounding'] as const) {
    assert.equal(wallpaperConfirmedFrameConflict({ ...diagnostics, limits: [{ ...limit, kind }] }, observed, findings), false)
  }
  assert.equal(wallpaperConfirmedFrameConflict({ ...diagnostics, limits: [{ ...limit, upper: { kind: 'safe', edge: 'right', name: 'Car' } }] }, observed, findings), false)
  assert.equal(wallpaperConfirmedFrameConflict({ ...diagnostics, limits: [{ ...limit, upper: { kind: 'safe', edge: 'left', name: 'Violin' } }] }, observed, findings), false)
  assert.equal(wallpaperConfirmedFrameConflict({ ...diagnostics, limits: [{ ...limit, lower: { kind: 'frame', edge: 'left', name: 'Violin' } }] }, observed, findings), false)
  const repeatedName = { ...observed, objectRoles: observed.objectRoles.map(object => object.entityId === 'violin' ? { ...object, name: 'Car' } : object) }
  assert.equal(wallpaperConfirmedFrameConflict(diagnostics, repeatedName, findings), false)
  assert.equal(wallpaperConfirmedFrameConflict(diagnostics, observed, findings.map(finding => ({ ...finding, sourceEdges: [] }))), false)
})

test('preserve-only findings stop on a true native frame view spanning the complete entity in the parallel axis', () => {
  const preserve = wallpaperSettingsSchema.parse({ ...settings, repairPolicy: { mode: 'preserve' }, sourceIntentPolicy: { ...sourceIntentPolicy, wholeSubjectSafety: 'extrema-v3' } })
  const cases = [
    { edge: 'left', rect: { x: 0, y: 0.2, width: 0.8, height: 0.5 }, crop: { x: 0, y: 0.18, width: 0.1, height: 0.55 } },
    { edge: 'right', rect: { x: 0.2, y: 0.2, width: 0.8, height: 0.5 }, crop: { x: 0.9, y: 0.18, width: 0.1, height: 0.55 } },
    { edge: 'top', rect: { x: 0.1, y: 0, width: 0.7, height: 0.6 }, crop: { x: 0.08, y: 0, width: 0.75, height: 0.1 } },
    { edge: 'bottom', rect: { x: 0.1, y: 0.4, width: 0.7, height: 0.6 }, crop: { x: 0.08, y: 0.9, width: 0.75, height: 0.1 } },
  ] as const
  for (const { edge, rect, crop } of cases) {
    const observed = wallpaperFramingObservationSchema.parse({ ...car(), objectRoles: car().objectRoles.map(object => ({ ...object, rect, sourceEdges: [edge] })), regions: car().regions.map(region => ({ ...region, rect })) })
    const findings = unclassifiedInspection(observed)
    assert.throws(() => fitWallpaperPlacement(source, observed, preserve, 'subject-first-v2', [], preserve.sourceIntentPolicy), error => {
      assert.ok(error instanceof WallpaperFramingConflictError)
      assert.equal(wallpaperConfirmedFrameConflict(error.diagnostics, observed, findings, undefined, preserve, [{ imageVersionId: 'native', sourceRect: crop }]), true, edge)
      return true
    })
  }
})

test('preserve-only early stops reject uncited, interior or incomplete crops and do not reinterpret explicit assessments', () => {
  const observed = car(), findings = unclassifiedInspection(observed)
  const preserve = wallpaperSettingsSchema.parse({ ...settings, repairPolicy: { mode: 'preserve' }, sourceIntentPolicy: { ...sourceIntentPolicy, wholeSubjectSafety: 'extrema-v3' } })
  const native = [{ imageVersionId: 'native', sourceRect: { x: 0, y: 0.18, width: 0.1, height: 0.55 } }]
  assert.throws(() => fitWallpaperPlacement(source, observed, preserve, 'subject-first-v2', [], preserve.sourceIntentPolicy), error => {
    assert.ok(error instanceof WallpaperFramingConflictError)
    for (const crops of [undefined, [], [{ imageVersionId: 'native' }], [{ ...native[0], imageVersionId: 'uncited' }],
      [{ imageVersionId: 'native', sourceRect: { x: 0.01, y: 0.18, width: 0.1, height: 0.55 } }],
      [{ imageVersionId: 'native', sourceRect: { x: 0, y: 0.3, width: 0.1, height: 0.2 } }],
      [{ imageVersionId: 'native', sourceRect: { x: 0, y: 0.2, width: 0.1, height: 0.49 } }]]) {
      assert.equal(wallpaperConfirmedFrameConflict(error.diagnostics, observed, findings, undefined, preserve, crops), false)
    }
    assert.equal(wallpaperConfirmedFrameConflict(error.diagnostics, observed, findings, undefined, settings, native), false)
    assert.equal(wallpaperConfirmedFrameConflict(error.diagnostics, observed, findings, [{ entityId: 'car', edge: 'left' }], preserve, native), false)
    for (const kind of ['uncertain', 'peripheral'] as const) {
      const assessed = findings.map(finding => ({ ...finding, frameEdgeAssessments: [{ edge: 'left' as const, kind }] }))
      assert.equal(wallpaperConfirmedFrameConflict(error.diagnostics, observed, assessed, undefined, preserve, native), false)
    }
    return true
  })
})
