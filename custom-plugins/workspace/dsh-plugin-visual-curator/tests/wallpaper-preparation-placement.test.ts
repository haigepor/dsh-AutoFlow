/** Exact coverage is evaluated against source pixels, even when expansion uses a historical layout. */
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { preparationPlacementChecks, preparationSafetySource, preparationVisibleSource } from '../src/host/wallpaper-preparation-placement.ts'
import { wallpaperGeometry } from '../src/shared/wallpaper-geometry.ts'
import { wallpaperPlanSchema, wallpaperSettingsSchema, type WallpaperPlan } from '../src/shared/wallpaper.ts'

const settings = wallpaperSettingsSchema.parse({})
const source = { width: settings.width, height: settings.height }
const plan = wallpaperPlanSchema.parse({
  version: 1, imageVersionId: 'original', mode: 'scene', subject: 'Source', evidence: 'Source image',
  priorities: [], anchors: [], truncations: [], uncertainties: [], regions: [],
  placement: { scale: 1, left: 0, top: 0 }, reason: 'Keep the image',
})

function subject(name: string, left: number, top: number, role: 'subject' | 'critical', safetyClass: 'automobile' | 'general'): WallpaperPlan['regions'][number] {
  return { name, rect: { x: left / source.width, y: top / source.height, width: 100 / source.width, height: 100 / source.height }, role, safetyClass }
}

test('expansion retains 100% of vehicle and critical bounds and 97% of each other subject by area', () => {
  const { left, top } = settings.safe
  const regions = [
    subject('general area miss', left - 2, top - 2, 'subject', 'general'),
    subject('general valid', left - 2, top, 'subject', 'general'),
    subject('bumper', left - 1, top, 'critical', 'general'),
    subject('whole vehicle', left, top - 1, 'subject', 'automobile'),
    subject('edge touch', left, top, 'critical', 'general'),
  ]
  assert.deepEqual(preparationPlacementChecks(wallpaperGeometry(source, plan, settings), settings, regions),
    ['safe-area-coverage:general area miss', 'safe-area-coverage:bumper', 'safe-area-coverage:whole vehicle'])
})

test('expansion verifies every partially discarded source pixel at the canvas edge', () => {
  const original = { width: 1200, height: 1750 }
  const shifted = { ...plan, placement: { scale: 2, left: -101, top: 301 } }
  const geometry = wallpaperGeometry(original, shifted, settings)
  assert.deepEqual(preparationVisibleSource(original, geometry), { left: 51, top: 0, width: 922, height: 1489 })
})

test('crop safety strips include every source pixel outside the projected output safety zone', () => {
  const scale = settings.width / 1665
  const frame = { left: -75 * scale, top: 0, width: source.width * scale, height: source.height * scale }
  assert.deepEqual(preparationSafetySource(source, frame, settings.safe), { left: 308, top: 932, width: 1199, height: 1520 })
})
