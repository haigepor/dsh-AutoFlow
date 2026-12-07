/** Source-framing conflicts retain actionable evidence and recover without authorizing anatomy changes. */
import assert from 'node:assert/strict'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { test } from 'node:test'
import sharp from 'sharp'
import { z } from 'zod'
import { brandString } from '@deepseek-ai/dsh-brand'
import { type RunId } from '../src/shared/model.ts'
import { wallpaperFramingObservationSchema, wallpaperRoleObservationOutputSchema, wallpaperSettingsSchema, wallpaperStateSchema, wallpaperViewSchema, wallpaperWorkImage, type WallpaperFramingObservation } from '../src/shared/wallpaper.ts'
import { resolveWallpaperProcessing, wallpaperRepairPolicySchema } from '../src/shared/wallpaper-policy.ts'
import { wallpaperFramingDetailRects, wallpaperFramingInspectionSchema, applyWallpaperFramingInspection, wallpaperUnverifiedFramingEdges, wallpaperVerifiedPeripheralEdges } from '../src/shared/wallpaper-framing.ts'
import { fitWallpaperPlacement, wallpaperGeometry, wallpaperPositionedLayout, wallpaperSourceContinuationTargets, wallpaperSourceExtensionEdges, wallpaperSourceFrameContacts, wallpaperFrameSafetyConflict, WallpaperFramingConflictError } from '../src/shared/wallpaper-geometry.ts'
import { wallpaperOriginalScenePrompt, wallpaperSourceContinuationInstructions } from '../src/media/wallpaper-generation.ts'
import { wallpaperFramingAnnotation } from '../src/media/wallpaper-render.ts'
import { dataOf, specOf, toJson } from '../src/host/runtime.ts'
import { wallpaperActualBoundary } from '../src/host/wallpaper-boundary.ts'
import { wallpaperRecovery } from '../src/client/wallpaper-recovery.ts'
import { imageWorkflowGallery } from '../src/client/workflow-image-branches.ts'
import { serviceFixture } from './helpers/service-fixture.ts'
import { wallpaperFixtureResponse } from './helpers/wallpaper-response.ts'

function observation(imageVersionId = 'watercolor'): WallpaperFramingObservation {
  const objects = [
    { entityId: 'woman', name: 'Woman', role: 'primary', safetyClass: 'general', evidence: 'Visible half-length painted figure', rect: { x: 0, y: 0.14, width: 0.85, height: 0.86 }, sourceEdges: ['left','bottom'], sourceIntent: { framing: 'partial', visibility: 'frame-cropped', preserve: ['Retain the head, hands and original visible pose without adding limbs'], relationships: ['Holds the violin and bow'], layoutFocus: { x: 0.14, y: 0.14, width: 0.34, height: 0.6 } } },
    { entityId: 'violin', name: 'Violin', role: 'primary', safetyClass: 'general', evidence: 'Complete held violin', rect: { x: 0.42, y: 0.355, width: 0.57, height: 0.18 }, sourceEdges: [], sourceIntent: { framing: 'whole', visibility: 'occluded', preserve: ['Retain the complete visible instrument'], relationships: ['Held under the chin'] } },
    { entityId: 'bow', name: 'Bow', role: 'critical-part', safetyClass: 'general', evidence: 'Complete visible bow', rect: { x: 0.2, y: 0.22, width: 0.68, height: 0.55 }, sourceEdges: [], sourceIntent: { framing: 'whole', visibility: 'visible', preserve: ['Retain both visible ends'], relationships: ['Held by the right hand'] } },
  ]
  return wallpaperFramingObservationSchema.parse({ version: 1, imageVersionId, mode: 'group', subject: 'Watercolor violin portrait', evidence: 'The original left sleeve and waist are cut by the frame.', priorities: [], anchors: [], truncations: ['Original left and bottom cuts'], uncertainties: [], objectRoles: objects, regions: objects.map(object => ({ entityId: object.entityId, name: object.name, role: object.role === 'primary' ? 'subject' : 'critical', rect: object.rect, safetyClass: object.safetyClass })), sourceMedium: 'painting', reason: 'Preserve visible framing', editPrompt: 'Extend only the watercolor background; never add anatomy.' })
}

function rainCloseUp(imageVersionId = 'rain') {
  const rect = { x: 0, y: 0.03, width: 0.99, height: 0.97 }
  return wallpaperFramingObservationSchema.parse({ ...observation(imageVersionId), subject: 'Rain close-up', mode: 'single', sourceMedium: 'photograph',
    objectRoles: [{ entityId: 'woman', name: 'Woman', role: 'primary', safetyClass: 'general', evidence: 'Head and shoulder close-up.',
      rect, sourceEdges: ['left', 'bottom'], sourceIntent: { framing: 'close-up', visibility: 'frame-cropped', preserve: ['Keep the hair and original framing.'], relationships: [], layoutFocus: { x: 0.4, y: 0.08, width: 0.5, height: 0.55 } } }],
    regions: [{ entityId: 'woman', name: 'Woman', role: 'subject', safetyClass: 'general', rect }],
  })
}

function portraitWithFeasibleBottom(imageVersionId?: string) {
  const observed = observation(imageVersionId)
  const shorterBow = { x: 0.2, y: 0.22, width: 0.68, height: 0.43 }
  return { ...observed, objectRoles: observed.objectRoles.map(row => row.entityId === 'bow' ? { ...row, rect: shorterBow } : row),
    regions: observed.regions.map(row => row.entityId === 'bow' ? { ...row, rect: shorterBow } : row) }
}

function singlePeripheralContact(imageVersionId: string): WallpaperFramingObservation {
  const observed = portraitWithFeasibleBottom(imageVersionId)
  const woman = observed.objectRoles.find(object => object.entityId === 'woman')!
  woman.sourceEdges = ['left']
  woman.rect = { ...woman.rect, height: 0.75 }
  return { ...observed, regions: observed.regions.map(region => region.entityId === 'woman' ? { ...region, rect: woman.rect } : region) }
}

const settings = wallpaperSettingsSchema.parse({ processing: resolveWallpaperProcessing(), sourceIntentPolicy: { version: 'source-intent-v2', minimumSubjectScaleRatio: 0.9, alignment: 'subject-center-v1' } })

test('reported protected frame truncation distinguishes preserved framing from authorized whole-subject repair', () => {
  const base = observation('source'), rect = { x: 0.2, y: 0, width: 0.6, height: 0.8 }
  const intent = { framing: 'whole', visibility: 'visible', preserve: ['Visible braids and face.'], relationships: [] }
  const observed = { ...base, mode: 'single', sourceMedium: 'photograph', truncations: ['The upper braid tips leave the original frame.'],
    objectRoles: [{ entityId: 'woman', name: 'Woman', role: 'primary', safetyClass: 'general', evidence: 'The source shows a clipped upper braid.', rect, sourceEdges: ['top'], sourceIntent: intent }],
    regions: [{ entityId: 'woman', name: 'Woman', role: 'subject', safetyClass: 'general', rect }] }
  const schema = wallpaperRoleObservationOutputSchema(undefined, true, true, true)
  assert.equal(schema.safeParse(observed).success, false)
  for (const visibility of ['frame-cropped', 'damaged']) assert.equal(schema.safeParse({ ...observed, objectRoles: observed.objectRoles.map(object => ({ ...object, sourceIntent: { ...intent, visibility } })) }).success, true)
  assert.equal(schema.safeParse({ ...observed, truncations: [] }).success, true)
})
const source = { width: 1024, height: 1536 }
const findings = (observed: WallpaperFramingObservation, detailIds: string[], corrected = false) => observed.objectRoles.map(object => ({
  entityId: object.entityId,
  rect: corrected ? object.entityId === 'woman' ? { x: 0, y: 0.06, width: 0.87, height: 0.94 } : object.entityId === 'violin' ? { x: 0.375, y: 0.235, width: 0.6, height: 0.21 } : { x: 0.25, y: 0.08, width: 0.56, height: 0.58 } : object.rect,
  sourceEdges: object.sourceEdges,
  sourceVisibility: object.sourceIntent.visibility,
  ...(object.sourceIntent.layoutFocus ? { layoutFocus: corrected ? { x: 0.2, y: 0.07, width: 0.6, height: 0.5 } : object.sourceIntent.layoutFocus } : {}),
  evidenceImageVersionIds: detailIds, reason: 'Compared the visible source pixels and real crop.',
}))

test('confirmed car frame cuts cannot be bypassed by calling the view whole', () => {
  const rect = { x: 0, y: 0.02, width: 1, height: 0.83 }
  const observed = wallpaperFramingObservationSchema.parse({ ...observation(), mode: 'single', sourceMedium: 'photograph',
    objectRoles: [{ entityId: 'car', name: 'Car', role: 'primary', safetyClass: 'automobile', evidence: 'Three frame cuts are visible.',
      rect, sourceEdges: ['left', 'top', 'right'], sourceIntent: { framing: 'whole', visibility: 'frame-cropped', preserve: ['Keep the source framing.'], relationships: [] } }],
    regions: [{ entityId: 'car', name: 'Car', role: 'subject', safetyClass: 'automobile', rect }],
  })
  assert.throws(() => fitWallpaperPlacement(source, observed, settings, 'subject-first-v2', [], settings.sourceIntentPolicy), error => {
    assert.ok(error instanceof WallpaperFramingConflictError)
    assert.deepEqual(error.diagnostics.edges, ['left', 'top', 'right'])
    return true
  })
  assert.doesNotThrow(() => fitWallpaperPlacement(source, observed, settings, 'subject-first-v2'))
})

test('final framing uses the full actual body regardless of the safe focus', () => {
  const sourceLayout = { version: 'source-intent-v2' as const, minimumSubjectScaleRatio: 0.9, expectedFrameContacts: wallpaperSourceFrameContacts(observation(), settings.sourceIntentPolicy) }
  const layoutFocus = { x: 0.4, y: 0.4, width: 0.23, height: 0.25 }
  const rect = { x: 0, y: 0.38, width: 0.75, height: 0.62 }
  const actual = (body: typeof rect) => ({ imageVersionId: 'output', regions: [{ entityId: 'woman', name: 'Woman', role: 'subject' as const, scope: 'core' as const, rect: body, layoutFocus }] })
  assert.deepEqual(wallpaperActualBoundary(actual(rect), 'single', settings, sourceLayout).hard, ['subject-overflow:Woman'])
  const opened = { x: 0.23, y: 0.38, width: 0.52, height: 0.42 }
  assert.deepEqual(wallpaperActualBoundary(actual(opened), 'single', settings, sourceLayout).hard, ['source-frame-lost:left:Woman', 'source-frame-lost:bottom:Woman'])
  assert.deepEqual(wallpaperActualBoundary(actual(opened), 'single', settings, { ...sourceLayout, expectedFrameContacts: [] }).hard, [])
})

test('an existing left crop permits trimming only the opposite background when whole-source placement has no fit', () => {
  const source = { width: 1536, height: 1024 }
  const sourceIntent = { framing: 'partial' as const, preserve: ['Keep both visible subjects.'], relationships: [] }
  const adult = { x: 0, y: 0.155, width: 0.37, height: 0.685 }, pup = { x: 0.257, y: 0.384, width: 0.335, height: 0.508 }
  const observed = wallpaperFramingObservationSchema.parse({ ...observation(), subject: 'Otters', sourceMedium: 'illustration',
    objectRoles: [
      { entityId: 'adult', name: 'Adult otter', role: 'primary', safetyClass: 'general', evidence: 'Adult body cut on left.', rect: adult, sourceEdges: ['left'],
        sourceIntent: { ...sourceIntent, visibility: 'frame-cropped', layoutFocus: { x: 0.085, y: 0.16, width: 0.285, height: 0.64 } } },
      { entityId: 'pup', name: 'Otter pup', role: 'primary', safetyClass: 'general', evidence: 'Pup sheltered next to adult.', rect: pup, sourceEdges: [],
        sourceIntent: { ...sourceIntent, visibility: 'occluded', layoutFocus: { x: 0.268, y: 0.388, width: 0.225, height: 0.41 } } },
    ],
    regions: [{ entityId: 'adult', name: 'Adult otter', role: 'subject', safetyClass: 'general', rect: adult },
      { entityId: 'pup', name: 'Otter pup', role: 'subject', safetyClass: 'general', rect: pup }],
  })
  const policy = { version: 'source-intent-v2' as const, minimumSubjectScaleRatio: 0.9, alignment: 'subject-fill-v1' as const,
    fill: { safeOccupancy: 0.86, maximumCenterDrift: 0.08, minimumRetainedAxis: 0.4, relativeLayout: { minimumRelativeScaleRatio: 0.8, minimumWholeAspectRatio: 0.65 } } }
  const placement = fitWallpaperPlacement(source, observed, settings, 'subject-first-v2', [], policy)
  const geometry = wallpaperGeometry(source, { ...observed, placement }, settings, policy)
  assert.deepEqual(geometry.checks, [])
  assert.equal(geometry.backgroundCrop, true)
  assert.equal(geometry.reviewWholeSubjects, false)
  assert.equal(geometry.left, 0)
  assert.equal(geometry.target.height, geometry.height)
  assert.ok(geometry.target.width < geometry.width)
  assert.ok(geometry.regions.every(region => region.left >= settings.safe.left && region.left + region.width <= settings.safe.left + settings.safe.width))
  assert.ok(wallpaperGeometry(source, { ...observed, placement: { ...placement, top: -1 } }, settings, policy).checks.includes('source-background-crop-unavailable'))
  assert.throws(() => fitWallpaperPlacement(source, observed, settings, 'subject-first-v2', [], { ...policy, fill: { ...policy.fill, minimumRetainedAxis: 0.7 } }), WallpaperFramingConflictError)
})

test('a cropped portrait reports incompatible scale limits without changing the source or safety template', () => {
  const observed = observation(), original = structuredClone(observed), frozen = structuredClone(settings)
  assert.throws(() => fitWallpaperPlacement(source, observed, settings, 'subject-first-v2', [], settings.sourceIntentPolicy), error => {
    assert.ok(error instanceof WallpaperFramingConflictError)
    assert.equal(error.code, 'source-framing-conflict')
    assert.equal(error.diagnostics.minimumScale.toFixed(3), '1.967')
    assert.equal(error.diagnostics.maximumScale?.toFixed(3), ((1587 - 24 - 282) / ((0.99 - 0.14) * 1024)).toFixed(3))
    assert.deepEqual(error.diagnostics.edges, ['left','bottom'])
    assert.ok(error.diagnostics.limits.every(limit => limit.axis === 'horizontal'))
    return true
  })
  assert.deepEqual(observed, original); assert.deepEqual(settings, frozen)
  const crops = wallpaperFramingDetailRects(observed)
  assert.ok(crops.length >= 2 && crops[0]?.x === 0 && crops.some(crop => crop.y + crop.height === 1))
})

test('a framing hold adapts only a locally verified peripheral edge and keeps the other cut', () => {
  const observed = portraitWithFeasibleBottom(), original = structuredClone(observed)
  const active = wallpaperSettingsSchema.parse({ ...settings, sourceIntentPolicy: {
    version: 'source-intent-v2', alignment: 'subject-fill-v1', peripheralFrameAdaptation: 'verified-v2', fill: { relativeLayout: {} },
  } })
  const sourceLayout = active.sourceIntentPolicy
  const [left, bottom] = wallpaperFramingDetailRects(observed)
  assert.ok(left && bottom)
  const crops = [{ imageVersionId: 'left-crop', sourceRect: left }, { imageVersionId: 'bottom-crop', sourceRect: bottom }]
  const ids = ['left-crop', 'bottom-crop']
  const withAssessment = (cropImageVersionId: string) => ({
    version: 'wallpaper-source-framing-v1', imageVersionId: observed.imageVersionId, result: 'confirmed', reason: 'Source crop was inspected.',
    findings: findings(observed, ids).map(row => ({ ...row, peripheralEdges: row.entityId === 'woman' ? [{ edge: 'left', detail: 'clothing-edge', cropImageVersionId }] : [] })),
  })
  const v2 = wallpaperFramingInspectionSchema(observed, ids, 'verified-v2')
  const omitted = { ...withAssessment('left-crop'), findings: findings(observed, ids) }
  assert.equal(v2.safeParse(omitted).success, false, 'Every entity in a new inspection requires an explicit assessment')
  assert.equal(wallpaperFramingInspectionSchema(observed, ids, 'verified-v1').safeParse(omitted).success, true, 'The former protocol can still replay its optional assessment')
  const result = (cropImageVersionId: string) => v2.parse(withAssessment(cropImageVersionId))
  const wrong = wallpaperVerifiedPeripheralEdges(observed, result('bottom-crop').findings, crops)
  assert.deepEqual(wrong, [])
  assert.throws(() => fitWallpaperPlacement(source, observed, active, 'subject-first-v2', [], sourceLayout, wrong), WallpaperFramingConflictError)
  const approved = wallpaperVerifiedPeripheralEdges(observed, result('left-crop').findings, crops)
  assert.deepEqual(approved, [{ entityId: 'woman', edge: 'left', detail: 'clothing-edge' }])
  const car = { ...observed, objectRoles: observed.objectRoles.map(object => object.entityId === 'woman' ? { ...object, safetyClass: 'automobile' as const } : object) }
  assert.deepEqual(wallpaperVerifiedPeripheralEdges(car, result('left-crop').findings, crops), [])
  assert.throws(() => fitWallpaperPlacement(source, observed, settings, 'subject-first-v2', [], settings.sourceIntentPolicy, approved), WallpaperFramingConflictError)
  const placement = fitWallpaperPlacement(source, observed, active, 'subject-first-v2', [], sourceLayout, approved)
  const plan = { ...observed, placement }
  assert.deepEqual(placement.adaptedSourceEdges, approved)
  assert.ok(placement.left > 0)
  assert.equal(placement.top + Math.round(source.height * placement.scale), active.height)
  assert.deepEqual(wallpaperSourceFrameContacts(plan, sourceLayout).map(contact => contact.edge), ['bottom'])
  assert.deepEqual(wallpaperGeometry(source, plan, active, sourceLayout).checks, [])
  assert.deepEqual(wallpaperGeometry(source, { ...plan, placement: { ...placement, top: placement.top - 1 } }, active, sourceLayout).checks, ['source-framing:bottom'])
  assert.deepEqual(observed, original)
})

test('native contact review accounts for each real cut without relaxing other source edges', () => {
  const observed = portraitWithFeasibleBottom()
  const { sourceIntentPolicy, ...base } = settings
  const active = wallpaperSettingsSchema.parse({ ...base, sourceIntentPolicy: {
    version: 'source-intent-v2', alignment: 'subject-fill-v1', peripheralFrameAdaptation: 'verified-v4', fill: { relativeLayout: {} },
  } })
  const [left, bottom] = wallpaperFramingDetailRects(observed)
  assert.ok(left && bottom)
  const crops = [{ imageVersionId: 'left-crop', sourceRect: left }, { imageVersionId: 'bottom-crop', sourceRect: bottom }]
  const ids = crops.map(crop => crop.imageVersionId)
  const sourceFindings = findings(observed, ids)
  const confirmed = { version: 'wallpaper-source-framing-v1', imageVersionId: observed.imageVersionId, result: 'confirmed', reason: 'The native crops show a fabric contact on the left and the original intentional half-body cut at the bottom.' }
  const old = { ...confirmed, findings: sourceFindings.map(row => ({ ...row, peripheralEdges: [] })) }
  assert.equal(wallpaperFramingInspectionSchema(observed, ids, 'verified-v3', crops).safeParse(old).success, true)
  const schema = wallpaperFramingInspectionSchema(observed, ids, 'verified-v4', crops)
  assert.equal(schema.safeParse(old).success, false)
  const lateral = { edge: 'left', kind: 'peripheral', detail: 'clothing-edge', cropImageVersionId: 'left-crop' }
  const lower = { edge: 'bottom', kind: 'keep-contact' }
  const response = (frameEdgeAssessments: readonly object[]) => ({
    ...confirmed, findings: sourceFindings.map(row => ({ ...row, frameEdgeAssessments: row.entityId === 'woman' ? frameEdgeAssessments : [] })),
  })
  for (const invalid of [[], [lower], [lateral, lateral], [{ ...lateral, cropImageVersionId: 'bottom-crop' }, lower]]) {
    assert.equal(schema.safeParse(response(invalid)).success, false)
  }
  const parsed = schema.parse(response([lateral, lower]))
  assert.deepEqual(schema.parse(parsed), parsed)
  const corrected = applyWallpaperFramingInspection(observed, parsed.findings, 'verified-v4', crops)
  const adapted = wallpaperVerifiedPeripheralEdges(corrected, parsed.findings, crops)
  const unresolved = schema.parse(response([{ edge: 'left', kind: 'uncertain' }, lower]))
  assert.deepEqual(wallpaperVerifiedPeripheralEdges(corrected, unresolved.findings, crops), [])
  assert.throws(() => fitWallpaperPlacement(source, observed, settings, 'subject-first-v2', [], sourceIntentPolicy), WallpaperFramingConflictError)
  const placement = fitWallpaperPlacement(source, corrected, active, 'subject-first-v2', [], active.sourceIntentPolicy, adapted)
  assert.deepEqual(placement.adaptedSourceEdges, [{ entityId: 'woman', edge: 'left', detail: 'clothing-edge' }])
  const plan = { ...corrected, placement }
  assert.deepEqual(wallpaperSourceFrameContacts(plan, active.sourceIntentPolicy).map(contact => contact.edge), ['bottom'])
  assert.deepEqual(wallpaperGeometry(source, plan, active, active.sourceIntentPolicy).checks, [])
})

test('verified peripheral crops can refine a whole assembly that is cropped at the frame', () => {
  const rect = { x: 0, y: 0.01, width: 1, height: 0.99 }
  const sourceEdges = ['left', 'right', 'bottom']
  const entityId = 'station'
  const preserve = ['Retain the main ring, central modules and connected trusses.']
  const relationships = ['Both outer panel arrays attach to the central structure.']
  const layoutFocus = { x: 0.23, y: 0.01, width: 0.66, height: 0.74 }
  const observed = wallpaperFramingObservationSchema.parse({ ...observation('station-source'), mode: 'single', sourceMedium: 'illustration', subject: 'Orbital station',
    objectRoles: [{ entityId, name: 'Orbital station', role: 'primary', safetyClass: 'general', rect, sourceEdges, evidence: 'The main ring and modules are visible with outer panel arrays cut by the frame.', sourceIntent: { framing: 'whole', visibility: 'frame-cropped', preserve, relationships } }],
    regions: [{ entityId, name: 'Orbital station', role: 'subject', safetyClass: 'general', rect }],
  })
  const original = structuredClone(observed)
  const nativeSize = { width: 1672, height: 941 }, cropTop = 9 / nativeSize.height, cropBottom = 475 / nativeSize.height
  const crops = [
    { imageVersionId: 'left', sourceRect: { x: 0, y: cropTop, width: 0.5, height: 1 - cropTop } },
    { imageVersionId: 'right', sourceRect: { x: 0.5, y: cropTop, width: 0.5, height: 1 - cropTop } },
    { imageVersionId: 'bottom', sourceRect: { x: 0, y: cropBottom, width: 1, height: 1 - cropBottom } },
  ]
  const ids = crops.map(crop => crop.imageVersionId)
  const peripheralEdges = sourceEdges.map(edge => ({ edge, detail: 'repeat-structure-edge', cropImageVersionId: edge }))
  const finding = { entityId, rect, layoutFocus, sourceEdges, peripheralEdges, evidenceImageVersionIds: ids, reason: 'The native edge crops show repeated panel sections crossing the outer frame. The main ring, hubs and connecting trusses are inside the frame.' }
  const response = { version: 'wallpaper-source-framing-v1', imageVersionId: observed.imageVersionId, result: 'corrected', reason: 'The core is intact, while peripheral sections reach the real frame.', findings: [finding] }
  const active = wallpaperSettingsSchema.parse({ ...settings, sourceIntentPolicy: {
    version: 'source-intent-v2', alignment: 'subject-fill-v1', peripheralFrameAdaptation: 'verified-v3', fill: { relativeLayout: {} },
  } })
  assert.equal(wallpaperFramingInspectionSchema(observed, ids, 'verified-v2', crops).safeParse(response).success, false)
  const schema = wallpaperFramingInspectionSchema(observed, ids, 'verified-v3', crops)
  assert.equal(schema.safeParse({ ...response, findings: [{ ...finding, layoutFocus: undefined }] }).success, false)
  assert.equal(schema.safeParse({ ...response, findings: [{ ...finding, layoutFocus: rect }] }).success, false)
  assert.equal(schema.safeParse({ ...response, findings: [{ ...finding, peripheralEdges: peripheralEdges.slice(0, 2) }] }).success, false)
  assert.equal(schema.safeParse({ ...response, findings: [{ ...finding, peripheralEdges: peripheralEdges.map(row => row.edge === 'left' ? { ...row, cropImageVersionId: 'right' } : row) }] }).success, false)
  const car = { ...observed, objectRoles: observed.objectRoles.map(object => ({ ...object, safetyClass: 'automobile' as const })) }
  assert.equal(wallpaperFramingInspectionSchema(car, ids, 'verified-v3', crops).safeParse(response).success, false)
  const parsed = schema.parse(response)
  const refined = applyWallpaperFramingInspection(observed, parsed.findings, 'verified-v3', crops)
  assert.deepEqual(refined.objectRoles[0]?.sourceIntent, { framing: 'partial', visibility: 'frame-cropped', preserve, relationships, layoutFocus })
  assert.deepEqual(refined.objectRoles[0]?.rect, rect)
  assert.deepEqual(refined.objectRoles[0]?.sourceEdges, sourceEdges)
  assert.throws(() => fitWallpaperPlacement(nativeSize, observed, active, 'subject-first-v2', [], active.sourceIntentPolicy), WallpaperFramingConflictError)
  const edges = wallpaperVerifiedPeripheralEdges(refined, parsed.findings, crops)
  assert.deepEqual(edges.map(row => row.edge), sourceEdges)
  const placement = fitWallpaperPlacement(nativeSize, refined, active, 'subject-first-v2', [], active.sourceIntentPolicy, edges)
  assert.deepEqual(placement.adaptedSourceEdges?.map(row => row.edge), ['right', 'bottom'])
  assert.deepEqual(wallpaperGeometry(nativeSize, { ...refined, placement }, active, active.sourceIntentPolicy).checks, [])
  const { peripheralEdges: peripheral, ...measured } = finding
  const classified = wallpaperFramingInspectionSchema(observed, ids, 'verified-v4', crops).parse({
    ...response, findings: [{ ...measured, frameEdgeAssessments: peripheral.map(edge => ({ ...edge, kind: 'peripheral' })) }],
  })
  const current = applyWallpaperFramingInspection(observed, classified.findings, 'verified-v4', crops)
  assert.deepEqual(current, refined)
  assert.deepEqual(wallpaperVerifiedPeripheralEdges(current, classified.findings, crops), edges)
  const initialWhole = { ...observed, objectRoles: observed.objectRoles.map(object => ({ ...object, sourceIntent: { ...object.sourceIntent, visibility: 'visible' as const } })) }
  const contactResponse = { ...response, findings: [{ ...measured, frameEdgeAssessments: peripheral.map(edge => ({ ...edge, kind: 'peripheral' })) }] }
  assert.equal(wallpaperFramingInspectionSchema(initialWhole, ids, 'verified-v4', crops).safeParse(contactResponse).success, false)
  const maskSchema = wallpaperFramingInspectionSchema(initialWhole, ids, 'verified-v4', crops, undefined, 'accepted-mask-v1')
  const reread = maskSchema.parse(contactResponse)
  const maskRefined = applyWallpaperFramingInspection(initialWhole, reread.findings, 'verified-v4', crops, 'accepted-mask-v1')
  assert.deepEqual(maskRefined, refined)
  const rounded = { ...contactResponse, findings: [{ ...contactResponse.findings[0], rect: { ...rect, y: 0.01001, height: 0.98999 } }] }
  const roundedResult = maskSchema.parse(rounded)
  assert.deepEqual(applyWallpaperFramingInspection(initialWhole, roundedResult.findings, 'verified-v4', crops, 'accepted-mask-v1'), refined)
  assert.equal(maskSchema.safeParse({ ...contactResponse, findings: [{ ...contactResponse.findings[0], frameEdgeAssessments: peripheral.map(edge => ({ ...edge, cropImageVersionId: 'not-an-admitted-crop', kind: 'peripheral' })) }] }).success, false)
  assert.deepEqual(initialWhole.objectRoles[0]?.sourceIntent.visibility, 'visible')
  assert.deepEqual(observed, original)
})

test('a crop-bound reread can correct boxes while retaining every entity, source cut and preservation requirement', () => {
  const observed = observation(), old = structuredClone(observed), schema = wallpaperFramingInspectionSchema(observed, ['crop-left'])
  const returned = findings(observed, [observed.imageVersionId, 'crop-left'], true).map(row => row.entityId === 'violin' ? { ...row, layoutFocus: row.rect } : row)
  const parsed = schema.parse({ version: 'wallpaper-source-framing-v1', imageVersionId: observed.imageVersionId, result: 'corrected', reason: 'The source geometry was reread.', findings: returned })
  assert.ok(parsed.findings.every(finding => finding.evidenceImageVersionIds.length === 1 && finding.evidenceImageVersionIds[0] === 'crop-left'))
  assert.deepEqual(schema.parse(parsed), parsed, 'A committed response can be replayed using the same strict schema')
  const corrected = applyWallpaperFramingInspection(observed, parsed.findings)
  assert.equal(corrected.objectRoles.find(object => object.entityId === 'violin')?.sourceIntent.layoutFocus, undefined)
  const plan = { ...corrected, placement: fitWallpaperPlacement(source, corrected, settings, 'subject-first-v2', [], settings.sourceIntentPolicy) }
  assert.deepEqual(wallpaperGeometry(source, plan, settings, settings.sourceIntentPolicy).checks, [])
  assert.equal(plan.placement.left, 0)
  assert.equal(plan.placement.top + Math.round(source.height * plan.placement.scale), settings.height)
  assert.deepEqual(corrected.objectRoles.map(object => [object.entityId, object.role, object.sourceIntent.preserve, object.sourceIntent.relationships]), observed.objectRoles.map(object => [object.entityId, object.role, object.sourceIntent.preserve, object.sourceIntent.relationships]))
  assert.deepEqual(observed, old)
  const invalid = { ...parsed, findings: parsed.findings.slice(1) }
  assert.equal(schema.safeParse(invalid).success, false)
  assert.equal(schema.safeParse({ ...parsed, findings: parsed.findings.map(row => ({ ...row, evidenceImageVersionIds: ['unrelated-crop'] })) }).success, false)
  assert.equal(schema.safeParse({ ...parsed, findings: parsed.findings.map(row => ({ ...row, evidenceImageVersionIds: [observed.imageVersionId] })) }).success, false)
  assert.equal(schema.safeParse({ ...parsed, findings: parsed.findings.map(row => row.entityId === 'violin' ? { ...row, layoutFocus: { ...row.rect, width: row.rect.width / 2 } } : row) }).success, false)
  assert.equal(schema.safeParse({ ...parsed, findings: parsed.findings.map((row, index) => index ? row : { ...row, layoutFocus: { x: 0.9, y: 0.1, width: 0.1, height: 0.2 } }) }).success, false)
  assert.equal(schema.safeParse({ ...parsed, findings: parsed.findings.map(row => ({ ...row, framing: 'whole' })) }).success, false)
})

test('source annotations retain original dimensions and do not alter their input pixels', async () => {
  const pixels = await sharp({ create: { ...source, channels: 3, background: '#7962a3' } }).png().toBuffer(), original = Buffer.from(pixels)
  const marked = await wallpaperFramingAnnotation(pixels, source, observation()), metadata = await sharp(marked).metadata()
  assert.equal(metadata.width, source.width); assert.equal(metadata.height, source.height)
  assert.equal(pixels.equals(original), true); assert.equal(marked.equals(pixels), false)
})

test('unreported borders near an already cropped close-up are selected before known edges', () => {
  const observed = rainCloseUp()
  const suspects = wallpaperUnverifiedFramingEdges(observed, { width: 1086, height: 1448 }, 48)
  assert.deepEqual(suspects.map(candidate => candidate.edge), ['right', 'top'])
  const [right, top] = wallpaperFramingDetailRects(observed, suspects)
  assert.ok(right && right.x + right.width === 1)
  assert.equal(top?.y, 0)
})

for (const outcome of ['confirmed','uncertain','corrected','technical-retry','annotation-retry', 'unreported-edges', 'verified-periphery'] as const) test(`source-only recovery retains planning evidence after ${outcome}`, async t => {
  const f = await serviceFixture()
  t.after(f.cleanup)
  f.service.config.wallpaper.processing = resolveWallpaperProcessing()
  f.service.config.wallpaper.repairPolicy = wallpaperRepairPolicySchema.parse({})
  f.service.config.wallpaper.decision = { version: 'wallpaper-decision-v1', enabled: false, maxRoundsPerImage: 2, maxDetailRequests: 1 }
  const path = join(f.root, 'watercolor.png')
  await writeFile(path, await sharp({ create: { ...(outcome === 'unreported-edges' ? { width: 1086, height: 1448 } : source), channels: 3, background: '#7962a3' } }).png().toBuffer())
  let plans = 0, inspections = 0
  const send = f.http.request.bind(f.http)
  f.http.request = async (url, request) => {
    if (!url.startsWith('https://vision.example.test')) return send(url, request)
    const messages = z.object({ messages: z.array(z.object({ role: z.string(), content: z.union([z.string(), z.array(z.object({ text: z.string().optional() }).passthrough())]) })) }).parse(JSON.parse(Buffer.from(request.body ?? []).toString('utf8'))).messages
    const content = messages.find(message => message.role === 'user')?.content
    assert.ok(Array.isArray(content))
    const text = content[0]?.text; assert.ok(text)
    const descriptor = z.object({ input: z.object({ images: z.array(z.object({ imageVersionId: z.string(), role: z.string() })), usage: z.unknown() }), outputSchema: z.object({ properties: z.record(z.string(), z.unknown()), required: z.array(z.string()).optional() }) }).parse(JSON.parse(text))
    const original = descriptor.input.images.find(image => image.role === 'wallpaper-original'); assert.ok(original)
    const recorded = outcome === 'unreported-edges' ? rainCloseUp(original.imageVersionId)
      : outcome === 'verified-periphery' ? singlePeripheralContact(original.imageVersionId)
      : observation(original.imageVersionId)
    // Current general-subject rules permit side overflow; these recovery cases exercise the strict top edge.
    const observed = outcome === 'unreported-edges' ? recorded : {
      ...recorded,
      objectRoles: recorded.objectRoles.map(object => object.entityId === 'woman' ? {
        ...object, rect: { x: 0.06, y: 0, width: 0.85, height: object.rect.y + object.rect.height },
        sourceEdges: object.sourceEdges.map(edge => edge === 'left' ? 'top' as const : edge),
      } : object),
    }
    observed.regions = observed.regions.map(region => {
      const object = observed.objectRoles.find(object => object.entityId === region.entityId)
      assert.ok(object)
      return { ...region, rect: object.rect }
    })
    let output: object
    if (descriptor.outputSchema.required?.includes('measurements')) {
      const pixels = outcome === 'unreported-edges' && inspections > 0
        ? { ...observed, objectRoles: observed.objectRoles.map(object => ({ ...object, rect: { x: 0, y: 0, width: 1, height: 1 } })) } : observed
      output = z.record(z.string(), z.unknown()).parse(wallpaperFixtureResponse(descriptor, pixels, f.repository.list('imageVersion')))
    } else if ('findings' in descriptor.outputSchema.properties) {
      inspections++
      const crops = descriptor.input.images.filter(image => image.role === 'wallpaper-original-detail-only').map(image => image.imageVersionId)
      assert.ok(crops.length > 0)
      const requested = z.object({ items: z.object({ properties: z.object({ entityId: z.object({ enum: z.array(z.string()) }) }) }) }).parse(descriptor.outputSchema.properties.findings).items.properties.entityId.enum
      const usage = z.object({ imageRepresentations: z.array(z.object({ imageVersionId: z.string(), sourceImageVersionId: z.string().optional(), sourceRect: z.object({ x: z.number(), y: z.number(), width: z.number(), height: z.number() }).optional() })), identicalImageAliases: z.record(z.string(), z.string()).optional(), edgeCrops: z.array(z.object({ imageVersionId: z.string(), frameEdges: z.array(z.string()) })) }).parse(descriptor.input.usage)
      const nativeCrops = usage.imageRepresentations.flatMap(view => {
        const supplied = crops.includes(view.imageVersionId) || descriptor.input.images.some(image => image.imageVersionId === usage.identicalImageAliases?.[view.imageVersionId])
        if (view.sourceImageVersionId !== original.imageVersionId || !view.sourceRect || !supplied) return []
        const coverage = usage.edgeCrops.find(crop => crop.imageVersionId === view.imageVersionId); assert.ok(coverage)
        return [{ imageVersionId: view.imageVersionId, sourceRect: view.sourceRect, frameEdges: coverage.frameEdges }]
      })
      const inspected = findings(observed, [], outcome === 'corrected').filter(row => requested.includes(row.entityId))
      if (outcome === 'corrected') {
        const first = inspected[0]
        assert.ok(first)
        inspected[0] = { ...first, rect: { x: 0.06, y: 0, width: 0.87, height: 1 } }
      }
      if (outcome === 'unreported-edges') {
        assert.deepEqual(z.object({ unverifiedSourceEdges: z.array(z.object({ edge: z.string() })) }).parse(descriptor.input.usage).unverifiedSourceEdges.map(candidate => candidate.edge), ['right', 'top'])
        inspected[0] = { ...inspected[0]!, rect: { x: 0, y: 0, width: 1, height: 1 }, sourceEdges: ['left', 'bottom', 'right', 'top'] }
      }
      if (outcome === 'verified-periphery') {
        assert.ok(usage.edgeCrops.some(crop => crop.imageVersionId === crops[0] && crop.frameEdges.includes('top')))
      }
      output = { version: 'wallpaper-source-framing-v1', imageVersionId: original.imageVersionId, result: outcome === 'uncertain' ? 'uncertain' : outcome === 'corrected' || outcome === 'unreported-edges' ? 'corrected' : 'confirmed', reason: 'Source crop evidence has been inspected.',
        findings: inspected.map(row => {
          const evidence = nativeCrops.filter(crop => Math.max(crop.sourceRect.x, row.rect.x) < Math.min(crop.sourceRect.x + crop.sourceRect.width, row.rect.x + row.rect.width)
            && Math.max(crop.sourceRect.y, row.rect.y) < Math.min(crop.sourceRect.y + crop.sourceRect.height, row.rect.y + row.rect.height)
            && (!row.sourceEdges.length || row.sourceEdges.some(edge => crop.frameEdges.includes(edge))))
          assert.ok(evidence.length)
          return { ...row, evidenceImageVersionIds: evidence.map(crop => crop.imageVersionId), frameEdgeAssessments: row.sourceEdges.map(edge => {
            if (outcome !== 'verified-periphery' || row.entityId !== 'woman' || edge !== 'top') return { edge, kind: 'keep-contact' }
            const top = evidence.find(crop => crop.frameEdges.includes('top')); assert.ok(top)
            return { edge, kind: 'peripheral', detail: 'clothing-edge', cropImageVersionId: top.imageVersionId }
          }) }
        }) }
    } else {
      plans++
      output = { ...observed, ...('actionPartIds' in descriptor.outputSchema.properties ? { actionPartIds: outcome === 'unreported-edges' ? [] : ['bow'] } : {}),
        ...('presentationAssessments' in descriptor.outputSchema.properties ? { presentationAssessments: observed.objectRoles.filter(object => object.role === 'primary').map(object => ({ entityId: object.entityId, kind: 'independent', evidence: object.evidence })) } : {}),
        ...('handAssessments' in descriptor.outputSchema.properties ? { handAssessments: observed.objectRoles.filter(object => object.role === 'primary').map(object => object.entityId === 'woman'
          ? { entityId: object.entityId, kind: 'person', left: { kind: 'ordinary' }, right: { kind: 'ordinary' } }
          : { entityId: object.entityId, kind: 'non-person' }) } : {}) }
      output = z.record(z.string(), z.unknown()).parse(wallpaperFixtureResponse(descriptor, output))
    }
    const malformed = outcome === 'technical-retry' && inspections === 1
    return { status: 200, headers: { 'content-type': 'application/json' }, bytes: Buffer.from(JSON.stringify({ choices: [{ message: { content: malformed ? 'invalid JSON' : JSON.stringify(output) }, finish_reason: 'stop' }] })) }
  }
  await f.service.initialize()
  const importBytes = f.files.importBytes.bind(f.files)
  let failAnnotation = outcome === 'annotation-retry'
  f.files.importBytes = async (...args) => {
    if (failAnnotation && inspections > 0) { failAnnotation = false; throw new Error('The reviewed source annotation could not be saved.') }
    return importBytes(...args)
  }
  const receipt = z.object({ runId: z.string() }).parse(await f.action('direct-crop-start', { operationId: 'framing-'+outcome, name: 'Framing regression', source: { kind: 'local', files: [{ path, name: 'watercolor.png' }] } }))
  await f.jobs.drain()
  const read = async (runId: string) => z.object({ state: wallpaperStateSchema }).parse(await f.action('wallpaper-read', { sourceRunId: receipt.runId, runId, offset: 0, limit: 1 })).state
  let currentId = receipt.runId, state = await read(currentId), item = state.items[0]; assert.ok(item)
  assert.equal(plans, 1); assert.equal(inspections, 1, item.reason); assert.equal(item.edits, 0)
  assert.ok(item.framingConflict?.analysisId && item.framingConflict.inspection?.detailIds.length)
  const originalRun = JSON.stringify(f.domain.require('run', receipt.runId)), originalPixels = await readFile(path)
  if (outcome === 'technical-retry' || outcome === 'annotation-retry') {
    assert.equal(item.status, 'technical-failed'); assert.equal(item.framingConflict.inspection.status, 'failed')
    const requestId = item.framingConflict.inspection.requestId
    currentId = z.object({ runId: z.string() }).parse(await f.action('wallpaper-continue', { runId: currentId, operationId: 'retry-framing', reinspect: { imageVersionId: item.imageVersionId } })).runId
    await f.jobs.drain(); state = await read(currentId); item = state.items[0]; assert.ok(item)
    assert.equal(inspections, outcome === 'annotation-retry' ? 1 : 2); assert.equal(plans, 1)
    assert.equal(item.framingConflict?.inspection?.requestId, requestId)
    assert.equal(JSON.stringify(f.domain.require('run', receipt.runId)), originalRun)
  }
  assert.equal(item.edits, 0)
  if (outcome === 'unreported-edges') {
    assert.deepEqual(item.framingConflict?.observation.objectRoles[0]?.sourceEdges, ['left', 'bottom'])
    assert.ok(item.framingConflict?.diagnostics.edges.includes('top') && item.framingConflict.diagnostics.edges.includes('right'))
    assert.equal(item.framingConflict?.diagnostics.version, 'source-framing-conflict-v1')
  }
  const cleared = outcome === 'verified-periphery'
  assert.equal(item.framingConflict?.resolution, outcome === 'uncertain' ? 'uncertain' : cleared ? 'cleared' : 'blocked', item.reason)
  if (cleared) {
    assert.equal(item.attempts.length, 1); assert.deepEqual(item.attempts[0]?.checks, [])
    const plan = item.attempts[0]!.plan
    const approved = plan.placement.adaptedSourceEdges
    assert.ok(approved)
    assert.deepEqual(approved, [{ entityId: 'woman', edge: 'top', detail: 'clothing-edge' }])
    const fabricated: typeof plan = { ...plan, placement: { ...plan.placement, adaptedSourceEdges: [...approved, { entityId: 'woman', edge: 'bottom', detail: 'clothing-edge' }] } }
    const activeSettings = wallpaperSettingsSchema.parse(specOf(f.domain.require('run', currentId)).fixed.wallpaper)
    assert.deepEqual(wallpaperGeometry(source, fabricated, activeSettings, activeSettings.sourceIntentPolicy).checks, [])
    const runs = f.repository.list('run').length, requests = f.repository.list('request').length
    await assert.rejects(f.action('wallpaper-plan-update', { runId: currentId, imageVersionId: item.imageVersionId, operationId: 'invented-frame-approval', plan: toJson(fabricated) }), { code: 'constraint-conflict', stage: 'wallpaper-replan' })
    assert.equal(f.repository.list('run').length, runs)
    assert.equal(f.repository.list('request').length, requests)
    assert.equal(JSON.stringify(f.domain.require('run', receipt.runId)), originalRun)
  } else {
    assert.equal(item.status, 'needs-review'); assert.equal(item.errorCode, undefined); assert.equal(item.attempts.length, 0)
    const view = await f.action('wallpaper-read', { sourceRunId: receipt.runId, runId: currentId, offset: 0, limit: 1 })
    const parsed = wallpaperViewSchema.parse(view)
    assert.equal(wallpaperRecovery(parsed, item, undefined).kind, 'none')
    assert.ok(imageWorkflowGallery('planning', item).some(slide => slide.label === 'wallpaperFramingAnnotation'))
    if (outcome === 'confirmed') {
      const wire = z.object({ bundle: z.object({ promptVersion: z.literal('wallpaper-source-framing-v1'), operation: z.literal('wallpaper-plan'), images: z.array(z.object({ imageVersionId: z.string(), digest: z.string(), role: z.string() })), inputText: z.string() }) })
      const recorded = f.repository.list('request').map(record => wire.safeParse(record.data)).find(result => result.success)
      assert.ok(recorded?.success)
      const expected = JSON.parse(await readFile(new URL('./fixtures/wallpaper-framing.expected.json', import.meta.url), 'utf8'))
      const inspection = item.framingConflict?.inspection
      assert.ok(inspection)
      assert.deepEqual(inspection.findings?.map(finding => finding.entityId), ['woman'])
      assert.ok(inspection.observation)
      assert.deepEqual(inspection.observation.objectRoles.filter(object => object.entityId !== 'woman'), item.framingConflict?.observation.objectRoles.filter(object => object.entityId !== 'woman'))
      const usage = z.object({ input: z.object({ usage: z.object({ identicalImageAliases: z.record(z.string(), z.string()), edgeCrops: z.array(z.object({ imageVersionId: z.string(), sourceRect: z.object({ x: z.number(), y: z.number(), width: z.number(), height: z.number() }), frameEdges: z.array(z.string()) })) }) }) }).parse(JSON.parse(recorded.data.bundle.inputText)).input.usage
      assert.deepEqual(inspection.detailIds, usage.edgeCrops.map(crop => crop.imageVersionId))
      const aliases = Object.entries(usage.identicalImageAliases)
      assert.equal(aliases.length, 1)
      const alias = aliases[0]; assert.ok(alias)
      const [bottomId, topId] = alias
      const bottom = usage.edgeCrops.find(crop => crop.imageVersionId === bottomId), top = usage.edgeCrops.find(crop => crop.imageVersionId === topId)
      assert.ok(bottom && top)
      assert.deepEqual(bottom.frameEdges, ['bottom']); assert.deepEqual(top.frameEdges, ['top'])
      assert.equal(top.sourceRect.y, 0); assert.equal(bottom.sourceRect.y + bottom.sourceRect.height, 1)
      assert.notDeepEqual(bottom.sourceRect, top.sourceRect)
      for (const crop of [top, bottom]) {
        assert.ok(crop.sourceRect.x <= 0.06 && crop.sourceRect.x + crop.sourceRect.width >= 0.91)
        assert.ok(inspection.detailIds.includes(crop.imageVersionId))
      }
      const bottomImage = f.domain.require('imageVersion', bottomId), topImage = f.domain.require('imageVersion', topId)
      assert.equal(bottomImage.parentImageVersionId, item.imageVersionId); assert.equal(topImage.parentImageVersionId, item.imageVersionId)
      assert.deepEqual(bottomImage.processing?.requestedRect, bottom.sourceRect); assert.deepEqual(topImage.processing?.requestedRect, top.sourceRect)
      assert.equal((await f.files.read(bottomImage.blob)).equals(await f.files.read(topImage.blob)), true)
      assert.equal(recorded.data.bundle.images.some(image => image.imageVersionId === bottomId), false)
      assert.ok(recorded.data.bundle.images.some(image => image.imageVersionId === topId && image.digest === bottomImage.blob.digest))
      assert.deepEqual({ promptVersion: recorded.data.bundle.promptVersion, operation: recorded.data.bundle.operation, imageRoles: recorded.data.bundle.images.map(image => image.role), status: item.status, reason: item.reason, resolution: item.framingConflict?.resolution, generations: item.attempts.filter(attempt => attempt.generation).length, recovery: wallpaperRecovery(parsed,item,undefined).kind, gallery: imageWorkflowGallery('planning',item).map(slide=>slide.label), citedCropCounts: inspection.findings?.map(finding => finding.evidenceImageVersionIds.filter(id => inspection.detailIds.includes(id)).length) }, expected)
    }
    await assert.rejects(f.action('wallpaper-continue', { runId: currentId, operationId: 'repeat-framing', reinspect: { imageVersionId: item.imageVersionId } }), { code: 'source-framing-conflict' })
  }
  assert.equal((await readFile(path)).equals(originalPixels), true)
  assert.equal(specOf(f.domain.require('run', currentId)).fixed.completeCanvasPolicy, 'provider-canvas-v1')
  assert.equal(dataOf(f.domain.require('run', currentId)).counts.cropGenerated, 0)
})

test('a cut assembly cannot both contact the canvas and meet whole-subject safety without a verified release', () => {
  const policy = wallpaperSettingsSchema.parse({ sourceIntentPolicy: { version: 'source-intent-v2', alignment: 'subject-fill-v1', wholeSubjectSafety: 'extrema-v1', peripheralFrameAdaptation: 'verified-v4' } }).sourceIntentPolicy
  const example = observation()
  const station = { ...example.objectRoles[0]!, entityId: 'station', name: 'Assembly', sourceEdges: ['left' as const], rect: { x: 0, y: 0.1, width: 0.9, height: 0.78 } }
  const observed = { ...example, objectRoles: [station] }
  assert.deepEqual(wallpaperFrameSafetyConflict(observed, settings, policy)?.edges, ['left'])
  assert.equal(wallpaperFrameSafetyConflict({ ...observed, placement: { left: 0, top: 0, scale: 1, adaptedSourceEdges: [{ entityId: 'station', edge: 'left', detail: 'repeat-structure-edge' }] } }, settings, policy), undefined)
})

test('whole frame-cropped entity with 1% near-edge rect refines cleanly to partial and pads edge crops', () => {
  const rect = { x: 0.04, y: 0.11, width: 0.95, height: 0.37 }
  const observed = wallpaperFramingObservationSchema.parse({
    ...observation('roses-source'),
    mode: 'single',
    subject: 'Orange roses',
    sourceMedium: 'photograph',
    objectRoles: [{
      entityId: 'rose-bouquet', name: '橙色玫瑰花束', role: 'primary', safetyClass: 'general',
      evidence: 'Outer leaf tips touch right edge.', rect, sourceEdges: ['right'],
      sourceIntent: { framing: 'whole', visibility: 'frame-cropped', preserve: ['Preserve all five orange rose heads and stems.'], relationships: [] },
    }],
    regions: [{ entityId: 'rose-bouquet', name: '橙色玫瑰花束', role: 'subject', safetyClass: 'general', rect }],
  })
  const [rightCrop] = wallpaperFramingDetailRects(observed)
  assert.ok(rightCrop)
  assert.ok(rightCrop.y < rect.y && rightCrop.y + rightCrop.height > rect.y + rect.height, 'Edge crop includes parallel margin for focus refinement')
  const crops = [{ imageVersionId: 'right-native', sourceRect: rightCrop }]
  const schema = wallpaperFramingInspectionSchema(observed, ['right-native'], 'verified-v4', crops)
  const valid = schema.parse({
    version: 'wallpaper-source-framing-v1', imageVersionId: 'roses-source', result: 'corrected',
    reason: 'Outer leaf tips reach the right edge while the five rose heads remain intact.',
    findings: [{
      entityId: 'rose-bouquet', rect, sourceEdges: ['right'],
      layoutFocus: { x: 0.25, y: 0.205, width: 0.62, height: 0.26 },
      evidenceImageVersionIds: ['right-native'],
      frameEdgeAssessments: [{ edge: 'right', kind: 'peripheral', detail: 'foliage-tip', cropImageVersionId: 'right-native' }],
      reason: 'Confirmed right foliage contact.',
    }],
  })
  const applied = applyWallpaperFramingInspection(observed, valid.findings, 'verified-v4', crops)
  const refined = applied.objectRoles[0]; assert.ok(refined)
  assert.equal(refined.sourceIntent.framing, 'partial')
  assert.equal(refined.rect.x + refined.rect.width, 1)
  assert.deepEqual(wallpaperVerifiedPeripheralEdges(applied, valid.findings, crops), [{ entityId: 'rose-bouquet', edge: 'right', detail: 'foliage-tip' }])

  // A rect far from the declared edge (>2%) still fails with an explicit edge diagnostic.
  const farResult = schema.safeParse({
    ...valid,
    findings: [{ ...valid.findings[0]!, rect: { x: 0.04, y: 0.11, width: 0.85, height: 0.37 } }],
  })
  assert.equal(farResult.success, false)
  assert.ok(farResult.error.issues.some(issue => issue.message.includes('right') && issue.message.includes('0 or 1')))
})

test('bounded portrait-shoulder-edge allows narrow lateral outpaint with realistic instructions while rejecting bottom/top or excessive width gaps', () => {
  const source = { width: 4000, height: 6000 }
  const rect = { x: 0, y: 0.02, width: 1, height: 0.98 }
  const focus = { x: 0.13, y: 0.02, width: 0.74, height: 0.73 }
  const portrait = wallpaperFramingObservationSchema.parse({
    ...observation('child-portrait'),
    mode: 'single',
    subject: 'Close-up child portrait in natural window light',
    sourceMedium: 'photograph',
    objectRoles: [{
      entityId: 'child', name: '幼童', role: 'primary', safetyClass: 'general',
      evidence: 'Half-body portrait whose outer shoulder sleeves touch the left and right edges and torso ends at bottom.',
      rect, sourceEdges: ['left', 'right', 'bottom'],
      sourceIntent: { framing: 'partial', visibility: 'frame-cropped', preserve: ['Preserve face, ponytail and striped sunlight.'], relationships: [], layoutFocus: focus },
    }],
    regions: [{ entityId: 'child', name: '幼童', role: 'subject', safetyClass: 'general', rect }],
  })
  const crops = [
    { imageVersionId: 'left-crop', sourceRect: { x: 0, y: 0, width: 0.5, height: 1 } },
    { imageVersionId: 'right-crop', sourceRect: { x: 0.5, y: 0, width: 0.5, height: 1 } },
    { imageVersionId: 'bottom-crop', sourceRect: { x: 0, y: 0.55, width: 1, height: 0.45 } },
  ]
  const schema = wallpaperFramingInspectionSchema(portrait, ['left-crop', 'right-crop', 'bottom-crop'], 'verified-v4', crops)
  // Bottom edge cannot be classified as portrait-shoulder-edge.
  const illegalBottom = schema.safeParse({
    version: 'wallpaper-source-framing-v1', imageVersionId: 'child-portrait', result: 'confirmed', reason: 'Test illegal bottom shoulder release.',
    findings: [{
      entityId: 'child', rect, sourceEdges: ['left', 'right', 'bottom'], layoutFocus: focus,
      evidenceImageVersionIds: ['left-crop', 'right-crop', 'bottom-crop'],
      frameEdgeAssessments: [
        { edge: 'left', kind: 'peripheral', detail: 'portrait-shoulder-edge', cropImageVersionId: 'left-crop' },
        { edge: 'right', kind: 'peripheral', detail: 'portrait-shoulder-edge', cropImageVersionId: 'right-crop' },
        { edge: 'bottom', kind: 'peripheral', detail: 'portrait-shoulder-edge', cropImageVersionId: 'bottom-crop' },
      ],
      reason: 'Illegal bottom release.',
    }],
  })
  assert.equal(illegalBottom.success, false)

  const valid = schema.parse({
    version: 'wallpaper-source-framing-v1', imageVersionId: 'child-portrait', result: 'confirmed', reason: 'Outer shoulder sleeves touch left and right; bottom remains half-body keep-contact.',
    findings: [{
      entityId: 'child', rect, sourceEdges: ['left', 'right', 'bottom'], layoutFocus: focus,
      evidenceImageVersionIds: ['left-crop', 'right-crop', 'bottom-crop'],
      frameEdgeAssessments: [
        { edge: 'left', kind: 'peripheral', detail: 'portrait-shoulder-edge', cropImageVersionId: 'left-crop' },
        { edge: 'right', kind: 'peripheral', detail: 'portrait-shoulder-edge', cropImageVersionId: 'right-crop' },
        { edge: 'bottom', kind: 'keep-contact' },
      ],
      reason: 'Verified lateral shoulder edges and bottom half-body cut.',
    }],
  })
  const adaptations = wallpaperVerifiedPeripheralEdges(portrait, valid.findings, crops)
  assert.deepEqual(adaptations, [
    { entityId: 'child', edge: 'left', detail: 'portrait-shoulder-edge' },
    { entityId: 'child', edge: 'right', detail: 'portrait-shoulder-edge' },
  ])

  const boundedSettings = wallpaperSettingsSchema.parse({
    compositionPolicy: { version: 'category-aware-v2', generalFillRatio: 0.92 },
    repairPolicy: { mode: 'repair-when-needed' },
    sourceFrameRepair: { enabled: true, marginPixels: 128 },
    processing: resolveWallpaperProcessing(),
    sourceIntentPolicy: {
      version: 'source-intent-v2', alignment: 'subject-fill-v1', wholeSubjectSafety: 'extrema-v3', peripheralFrameAdaptation: 'verified-v4',
      portraitShoulderOutpaint: { maxSingleSideWidthRatio: 0.1, maxTotalWidthRatio: 0.2 },
      fill: { safeOccupancy: 0.86, minimumRetainedAxis: 0.4, maximumCenterDrift: 0.08, relativeLayout: {} },
    },
  })
  const placement = fitWallpaperPlacement(source, portrait, boundedSettings, 'subject-first-v2', [], boundedSettings.sourceIntentPolicy, adaptations)
  assert.equal(Math.round(placement.top + source.height * placement.scale), boundedSettings.height, 'Bottom half-body cut stays anchored to canvas bottom')
  assert.deepEqual(placement.adaptedSourceEdges, adaptations)
  // Portrait shoulder edge must not add 128px extension margin during placement, while still surfacing in continuation targets.
  const plan = { ...portrait, placement }
  assert.deepEqual(wallpaperSourceExtensionEdges(plan, boundedSettings, boundedSettings.sourceIntentPolicy), [])
  const targets = wallpaperSourceContinuationTargets(plan, boundedSettings, source, boundedSettings.sourceIntentPolicy)
  assert.equal(targets.length, 2)
  assert.ok(targets.every(target => target.disposition === 'interior' && target.detail === 'portrait-shoulder-edge' && (target.gapWidthRatio ?? 0) > 0.08 && (target.gapWidthRatio ?? 0) <= 0.1))

  const continuationPrompt = wallpaperSourceContinuationInstructions(targets)
  assert.match(continuationPrompt, /幼童的左侧（约9\.0%画宽）、幼童的右侧（约9\.0%画宽）/)
  assert.match(continuationPrompt, /严禁凭空延展或新画前臂、手肘、手掌/)
  assert.match(continuationPrompt, /浅景深自然虚化/)
  const scenePrompt = wallpaperOriginalScenePrompt(plan, boundedSettings, wallpaperPositionedLayout(plan, source, boundedSettings, boundedSettings.sourceIntentPolicy), undefined, 'focal-target-v3', [], undefined, source)
  assert.match(scenePrompt, /幼童的左侧（约9\.0%画宽）、幼童的右侧（约9\.0%画宽）/)

  // Tightening the configured ceiling below the required 9% single-side / 18% total width gap rejects the adaptation.
  const strictSettings = wallpaperSettingsSchema.parse({
    ...boundedSettings,
    sourceIntentPolicy: {
      ...boundedSettings.sourceIntentPolicy!,
      portraitShoulderOutpaint: { maxSingleSideWidthRatio: 0.06, maxTotalWidthRatio: 0.12 },
    },
  })
  assert.throws(() => fitWallpaperPlacement(source, portrait, strictSettings, 'subject-first-v2', [], strictSettings.sourceIntentPolicy, adaptations), WallpaperFramingConflictError)
})

test('wallpaper-continue replanCurrent resets one framing-blocked image in place with current rules while keeping passed images intact', async t => {
  const f = await serviceFixture()
  t.after(f.cleanup)
  await f.service.initialize()
  const fileA = join(f.root, 'passed-portrait.png'), fileB = join(f.root, 'blocked-portrait.png')
  await writeFile(fileA, await sharp({ create: { width: 1200, height: 1800, channels: 3, background: '#5b7268' } }).png().toBuffer())
  await writeFile(fileB, await sharp({ create: { width: 1200, height: 1800, channels: 3, background: '#8a684e' } }).png().toBuffer())
  const started = z.object({ runId: z.string() }).parse(await f.action('direct-crop-start', {
    operationId: 'replan-current-seed', name: 'Replan current test',
    source: { kind: 'local', files: [{ path: fileA, name: 'passed-portrait.png' }, { path: fileB, name: 'blocked-portrait.png' }] },
  }))
  await f.jobs.drain()
  const run = f.domain.require('run', started.runId)
  const data = dataOf(run), state = wallpaperStateSchema.parse(data.checkpoint.wallpaper)
  const [first, second] = state.items
  assert.ok(first && second)
  first.status = 'passed'; first.originalId = first.imageVersionId
  second.status = 'needs-review'; second.originalId = second.imageVersionId; second.failedStep = 'planning'; second.reason = 'source-framing-conflict'; second.edits = 2
  second.framingConflict = {
    version: 'source-framing-review-v1',
    observation: observation(second.imageVersionId),
    diagnostics: { version: 'source-framing-conflict-v1', edges: ['left', 'right', 'bottom'], minimumScale: 0.46, maximumScale: 0.41, limits: [] },
    resolution: 'blocked',
    inspection: { requestId: `${run.id}:${second.imageVersionId}:framing:1`, status: 'resolved', detailIds: ['detail-1'], reason: 'Old frozen framing conflict' },
  }
  const spec = specOf(run), oldSettings = wallpaperSettingsSchema.parse(spec.fixed.wallpaper)
  if (oldSettings.sourceIntentPolicy?.alignment === 'subject-fill-v1') delete oldSettings.sourceIntentPolicy.portraitShoulderOutpaint
  await f.repository.commit({
    aggregateId: `run:${run.id}`, expectedRevision: run.revision, operationId: 'seed-settled-conflict', request: {},
    records: [{ ...run, revision: run.revision + 1, status: 'completed', spec: toJson({ ...spec, fixed: { ...spec.fixed, wallpaper: toJson(oldSettings) } }), data: toJson({ ...data, checkpoint: { ...data.checkpoint, wallpaper: toJson(state) } }) }],
    state: { runId: run.id },
  })
  const continued = z.object({ runId: z.string() }).parse(await f.action('wallpaper-continue', {
    runId: run.id, operationId: 'replan-second-image',
    replanCurrent: { scope: 'image', imageVersionId: second.imageVersionId },
  }))
  const nextRun = f.domain.require('run', continued.runId)
  const nextSpec = specOf(nextRun)
  const nextSettings = wallpaperSettingsSchema.parse(nextSpec.fixed.wallpaper)
  assert.equal(nextSettings.sourceIntentPolicy?.alignment, 'subject-fill-v1')
  assert.deepEqual(nextSettings.sourceIntentPolicy.portraitShoulderOutpaint, { maxSingleSideWidthRatio: 0.1, maxTotalWidthRatio: 0.2 })
  const nextPrompts = z.object({ framing: z.object({ text: z.string() }) }).parse(nextSpec.fixed.prompts)
  assert.match(nextPrompts.framing.text, /portrait-shoulder-edge/)
  const nextInitial = wallpaperStateSchema.parse(nextSpec.fixed.initialWallpaperState)
  assert.equal(nextInitial.items[0]?.status, 'passed', 'Other passed images remain untouched in place')
  assert.equal(nextInitial.items[1]?.status, 'queued')
  assert.equal(nextInitial.items[1]?.framingConflict, undefined)
  assert.equal(nextInitial.items[1]?.edits, 0)
  assert.deepEqual(nextInitial.items[1]?.attempts, [])
  assert.equal(nextSpec.fixed.completeCanvasInputPolicy, 'positioned-master-v1')
  assert.equal(wallpaperWorkImage(nextSpec.input), second.imageVersionId)
})

test('replanCurrent retains passed qualifications across policy updates, chained continues, and recovers falsely downgraded ancestors', async t => {
  const f = await serviceFixture()
  t.after(f.cleanup)
  f.service.config.wallpaper.processing = resolveWallpaperProcessing()
  f.service.config.wallpaper.repairPolicy = wallpaperRepairPolicySchema.parse({})
  f.service.config.wallpaper.decision = { version: 'wallpaper-decision-v1', enabled: false, maxRoundsPerImage: 2, maxDetailRequests: 1 }
  // Start run with an older policy so replanCurrent triggers a real directPolicy + settings change.
  const fileA = join(f.root, 'passed-full.png'), fileB = join(f.root, 'blocked-portrait.png')
  await writeFile(fileA, await sharp({ create: { width: 1845, height: 3280, channels: 3, background: '#182430' } }).png().toBuffer())
  await writeFile(fileB, await sharp({ create: { width: 1200, height: 1800, channels: 3, background: '#8a684e' } }).png().toBuffer())
  let allowSecondPlan = false
  const send = f.http.request.bind(f.http)
  f.http.request = async (url, request) => {
    if (!url.startsWith('https://vision.example.test')) return send(url, request)
    const messages = z.object({ messages: z.array(z.object({ role: z.string(), content: z.union([z.string(), z.array(z.object({ text: z.string().optional() }).passthrough())]) })) }).parse(JSON.parse(Buffer.from(request.body ?? []).toString('utf8'))).messages
    const content = messages.find(message => message.role === 'user')?.content
    assert.ok(Array.isArray(content))
    const text = content[0]?.text; assert.ok(text)
    const rawDescriptor = JSON.parse(text)
    const descriptor = z.object({ input: z.object({ operation: z.string(), images: z.array(z.object({ imageVersionId: z.string(), role: z.string() })), usage: z.unknown() }), outputSchema: z.object({ properties: z.record(z.string(), z.unknown()), required: z.array(z.string()).optional() }).passthrough() }).parse(rawDescriptor)
    const original = descriptor.input.images.find(image => image.role === 'wallpaper-original'); assert.ok(original)
    const actual = descriptor.input.images.find(image => image.role === 'actual-wallpaper')
    const safeRect = { x: 0.15, y: 0.34, width: 0.7, height: 0.46 }
    const cleanPlan = {
      version: 1, imageVersionId: original.imageVersionId, mode: 'single', subject: 'Centered portrait',
      evidence: 'The subject fits inside the safe area.', priorities: [], anchors: [], truncations: [], uncertainties: [],
      objectRoles: [{ entityId: 'person', name: 'Person', role: 'primary', safetyClass: 'general', evidence: 'Full subject inside safe area', rect: safeRect, sourceEdges: [], sourceIntent: { framing: 'whole', visibility: 'visible', preserve: ['Keep subject intact'], relationships: [] } }],
      regions: [{ entityId: 'person', name: 'Person', role: 'subject', safetyClass: 'general', rect: safeRect }],
      sourceMedium: 'photograph', reason: 'Clean 9:16 portrait', editPrompt: 'Keep the original intact.',
    }
    let output: object
    if (descriptor.outputSchema.required?.includes('measurements')) {
      output = z.record(z.string(), z.unknown()).parse(wallpaperFixtureResponse(descriptor, cleanPlan, f.repository.list('imageVersion')))
    } else if (descriptor.input.operation === 'wallpaper-review' && actual) {
      output = z.record(z.string(), z.unknown()).parse(wallpaperFixtureResponse(descriptor, {
        reviewVersion: 'wallpaper-review-source-v4',
        protocol: 'practical-v1',
        sourceImageVersionId: original.imageVersionId,
        outputImageVersionId: actual.imageVersionId,
        mode: 'single',
        subject: 'Centered portrait',
        actualLayout: { regions: [{ name: 'Person', entityId: 'person', role: 'subject', scope: 'core', rect: safeRect }] },
        defects: [],
        uncertainties: [],
        ...(descriptor.outputSchema.required?.includes('sourceMeasurements')
          ? { sourceMeasurements: { sourceImageVersionId: original.imageVersionId, measurements: [{ entityId: 'person', result: 'measured', rect: safeRect, reason: 'Visible subject in source.' }] } }
          : {}),
      }, f.repository.list('imageVersion')))
    } else if (!allowSecondPlan && f.domain.require('imageVersion', original.imageVersionId).geometry.width === 1200) {
      output = z.record(z.string(), z.unknown()).parse(wallpaperFixtureResponse(descriptor, observation(original.imageVersionId), f.repository.list('imageVersion')))
    } else if ('findings' in descriptor.outputSchema.properties) {
      output = { version: 'wallpaper-source-framing-v1', imageVersionId: original.imageVersionId, result: 'confirmed', reason: 'Blocked', findings: [] }
    } else {
      output = z.record(z.string(), z.unknown()).parse(wallpaperFixtureResponse(descriptor, {
        ...cleanPlan,
        ...('actionPartIds' in descriptor.outputSchema.properties ? { actionPartIds: [] } : {}),
        ...('presentationAssessments' in descriptor.outputSchema.properties ? { presentationAssessments: [{ entityId: 'person', kind: 'independent', evidence: 'Single subject' }] } : {}),
        ...('handAssessments' in descriptor.outputSchema.properties ? { handAssessments: [{ entityId: 'person', kind: 'person', left: { kind: 'ordinary' }, right: { kind: 'ordinary' } }] } : {}),
      }, f.repository.list('imageVersion')))
    }
    return { status: 200, headers: { 'content-type': 'application/json' }, bytes: Buffer.from(JSON.stringify({ choices: [{ message: { content: JSON.stringify(output) }, finish_reason: 'stop' }] })) }
  }
  await f.service.initialize()
  const started = z.object({ runId: z.string() }).parse(await f.action('direct-crop-start', {
    operationId: 'replan-retain-seed', name: 'Replan retain test',
    source: { kind: 'local', files: [{ path: fileA, name: 'passed-full.png' }, { path: fileB, name: 'blocked-portrait.png' }] },
  }))
  await f.jobs.drain()
  const runA = f.domain.require('run', started.runId)
  const stateA = wallpaperStateSchema.parse(dataOf(runA).checkpoint.wallpaper)
  assert.equal(stateA.items[0]?.status, 'passed', stateA.items[0]?.reason)
  assert.notEqual(stateA.items[1]?.status, 'passed')

  // Mutate config so replanCurrent produces a genuinely different directPolicy + settings from runA.
  f.service.config.wallpaper.sourceIntentPolicy = {
    version: 'source-intent-v2', minimumSubjectScaleRatio: 0.9, alignment: 'subject-fill-v1', wholeSubjectSafety: 'extrema-v3', peripheralFrameAdaptation: 'verified-v4',
    outlineVerification: 'native-crops-v1', boundaryInspection: 'projected-crop-v1',
    portraitShoulderOutpaint: { maxSingleSideWidthRatio: 0.08, maxTotalWidthRatio: 0.16 },
    fill: { safeOccupancy: 0.86, minimumRetainedAxis: 0.4, maximumCenterDrift: 0.08, relativeLayout: { minimumRelativeScaleRatio: 0.72, minimumWholeAspectRatio: 0.7 } },
  }
  const secondId = stateA.items[1]!.imageVersionId
  const replanned = z.object({ runId: z.string() }).parse(await f.action('wallpaper-continue', {
    runId: runA.id, operationId: 'replan-retain-image2',
    replanCurrent: { scope: 'image', imageVersionId: secondId },
  }))
  await f.jobs.drain()
  const runB = f.domain.require('run', replanned.runId)
  const stateB = wallpaperStateSchema.parse(dataOf(runB).checkpoint.wallpaper)
  assert.equal(specOf(runB).fixed.completeCanvasInputPolicy, 'positioned-master-v1')
  assert.equal(stateB.items[0]?.status, 'passed', `Passed item must stay passed after replanCurrent, got ${stateB.items[0]?.status}: ${stateB.items[0]?.reason}`)
  assert.equal(stateB.items[0]?.errorCode, undefined)
  const selectionB = f.repository.listIn(`run:${runB.id}`, 'selection').find(row => row.runId === runB.id && row.imageVersionId === stateB.items[0]?.attempts.at(-1)?.outputId)
  assert.ok(selectionB, 'Reused selection must be recorded on the replanCurrent child run')
  const assessmentB = f.repository.get('assessment', selectionB.assessmentId)
  assert.equal(z.object({ reusedQualification: z.object({ policyRunId: z.string() }) }).parse(assessmentB?.data).reusedQualification.policyRunId, runA.id)

  // A subsequent plain continue on runB must also keep the policy-retained item passed.
  const continued = z.object({ runId: z.string() }).parse(await f.action('wallpaper-continue', {
    runId: runB.id, operationId: 'replan-retain-plain-continue',
  }))
  await f.jobs.drain()
  const runC = f.domain.require('run', continued.runId)
  const stateC = wallpaperStateSchema.parse(dataOf(runC).checkpoint.wallpaper)
  assert.equal(stateC.items[0]?.status, 'passed', `Chained continue must retain passed item, got ${stateC.items[0]?.status}: ${stateC.items[0]?.reason}`)

  // Simulate a prior broken replan-current run where item 0 was falsely downgraded to technical-failed / reference-unavailable.
  const brokenState = structuredClone(stateB)
  brokenState.items[0]!.status = 'technical-failed'
  brokenState.items[0]!.failedStep = 'reviewing'
  brokenState.items[0]!.errorCode = 'reference-unavailable'
  brokenState.items[0]!.reason = 'The saved passing result has no matching review and selection evidence. Review this image before continuing.'
  const runBData = dataOf(runB), runBSpec = specOf(runB)
  const brokenRunId = brandString<RunId>('broken-replan-run-1')
  const brokenStamp = new Date(Date.now() + 60_000).toISOString()
  await f.repository.commit({
    aggregateId: `run:${brokenRunId}`, expectedRevision: 0, operationId: 'seed-broken-replan', request: {},
    records: [{ ...runB, id: brokenRunId, revision: 1, status: 'completed', createdAt: brokenStamp, spec: toJson({ ...runBSpec, input: { ...runBSpec.input, continuationOf: runC.id }, fixed: { ...runBSpec.fixed, completeCanvasInputPolicy: 'sole-original-v1' } }), data: toJson({ ...runBData, checkpoint: { ...runBData.checkpoint, wallpaper: toJson(brokenState) } }) }],
    state: { runId: brokenRunId },
  })
  allowSecondPlan = true
  const recovered = z.object({ runId: z.string() }).parse(await f.action('wallpaper-continue', {
    runId: brokenRunId, operationId: 'recover-from-broken-replan',
    replanCurrent: { scope: 'unresolved' },
  }))
  await f.jobs.drain()
  const runD = f.domain.require('run', recovered.runId)
  const stateD = wallpaperStateSchema.parse(dataOf(runD).checkpoint.wallpaper)
  assert.equal(specOf(runD).fixed.completeCanvasInputPolicy, 'positioned-master-v1', 'Recovery repairs completeCanvasInputPolicy')
  assert.equal(stateD.items[0]?.status, 'passed', `Broken ancestor item must be recovered to passed, got ${stateD.items[0]?.status}: ${stateD.items[0]?.reason}`)
  assert.equal(stateD.items[0]?.attempts.at(-1)?.outputId, stateA.items[0]?.attempts.at(-1)?.outputId, 'Recovered item must reuse its original passing output without regenerating')
})
