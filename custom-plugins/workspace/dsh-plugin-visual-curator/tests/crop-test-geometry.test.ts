import assert from 'node:assert/strict'
import test from 'node:test'
import { cropCanFit, cropEvidenceStrips, cropSafety, cropTestRect, maximumCropWidth } from '../src/host/crop-test-geometry.ts'
import type { CropTestProposal } from '../src/shared/crop-test.ts'
import { wallpaperSettingsSchema } from '../src/shared/wallpaper.ts'

const source = { width: 941, height: 1672 }
const settings = wallpaperSettingsSchema.parse({})
type Region = CropTestProposal['subjectRegions'][number]
type Bounds = [left: number, top: number, right: number, bottom: number]

function region(name: string, [left, top, right, bottom]: Bounds, protection: 'general' | 'critical' | 'automobile' = 'general'): Region {
  return { name, role: protection === 'critical' ? 'critical' : 'subject', safetyClass: protection === 'automobile' ? 'automobile' : 'general',
    rect: { x: left / source.width, y: top / source.height, width: (right - left) / source.width, height: (bottom - top) / source.height } }
}

function proposal(left: number, top: number, width: number, subjectRegions: Region[]): Extract<CropTestProposal, { kind: 'crop' }> {
  return { kind: 'crop', left, top, width, subjectRegions, summary: 'Source-pixel crop.' }
}

test('crop-test windows keep an exact wallpaper ratio on the original pixel grid', () => {
  const subjectRegions = [region('crane', [301, 717, 601, 1224])]
  assert.equal(maximumCropWidth(source), 936)
  assert.equal(maximumCropWidth({ width: 500, height: 655 }), 360)
  assert.equal(maximumCropWidth({ width: 8, height: 15 }), 0)
  assert.deepEqual(cropTestRect(source, proposal(5, 8, 936, subjectRegions)), { left: 5, top: 8, width: 936, height: 1664 })
  const crop = cropTestRect(source, proposal(110, 300, 738, subjectRegions))
  assert.deepEqual(crop, { left: 110, top: 300, width: 738, height: 1312 })
  assert.ok(crop)
  assert.equal(crop.width * settings.height, crop.height * settings.width)
  assert.equal(cropTestRect(source, proposal(110, 300, 739, subjectRegions)), undefined)
  assert.equal(cropTestRect(source, proposal(204, 300, 738, subjectRegions)), undefined)
  assert.equal(cropTestRect(source, proposal(110, 361, 738, subjectRegions)), undefined)
})

test('area-based safety requires 100% of each automobile and critical part, and 97% of each general subject', () => {
  const bounds: Bounds = [100.2, 600, 200.2, 800]
  const subjects = [region('general subject', bounds), region('bumper', bounds, 'automobile'), region('critical part', bounds, 'critical'),
    region('slightly outside on two axes', [101.2, 410.8, 201.2, 510.8])]
  const crop = { left: 0, top: 0, width: 738, height: 1312 }
  const measured = cropSafety(source, settings, crop, subjects)
  assert.deepEqual(measured.map(({ minimum, insideCrop }) => [minimum, insideCrop]), [[0.97, true], [1, true], [1, true], [0.97, true]])
  for (const entry of measured.slice(0, 3)) assert.ok(Math.abs(entry.retained - 0.97) < 1e-10)
  assert.ok(Math.abs((measured.at(-1)?.retained ?? 0) - 0.9604) < 1e-10)
  assert.deepEqual(cropSafety(source, settings, crop, [region('actual lost pixels', [737, 620, 740, 700])]), [
    { name: 'actual lost pixels', minimum: 0.97, insideCrop: false, retained: 0 },
  ])
})

test('a 100%-protected region can touch the exact safe-area boundary after coordinate conversion', () => {
  const original = { width: 738, height: 1312 }
  const subject: Region = { name: 'source covering the safety width', role: 'subject', safetyClass: 'automobile',
    rect: { x: 103.2 / original.width, y: 420 / original.height, width: 531.6 / original.width, height: 200 / original.height } }
  assert.equal(cropCanFit(original, settings, [subject]), true)
})

test('crop feasibility rules out a subject whose maximum retained area on both axes falls below 97%', () => {
  const largest = { left: 2, top: 4, width: 936, height: 1664 }
  const scale = largest.width / settings.width
  const safeWidth = settings.safe.width * scale, safeHeight = settings.safe.height * scale
  const safeLeft = largest.left + settings.safe.left * scale, safeTop = largest.top + settings.safe.top * scale
  const centered = (axisFraction: number) => {
    const width = safeWidth / axisFraction, height = safeHeight / axisFraction
    const left = safeLeft + (safeWidth - width) / 2, top = safeTop + (safeHeight - height) / 2
    return region('Complete visible subject', [left, top, left + width, top + height])
  }
  const insufficient = centered(0.98)
  const boundary = centered(Math.sqrt(0.97))
  assert.ok(Math.abs(cropSafety(source, settings, largest, [insufficient])[0]!.retained - 0.9604) < 1e-10)
  assert.equal(cropCanFit(source, settings, [insufficient]), false)
  assert.equal(cropCanFit(source, settings, [boundary]), true)
})

test('crop feasibility requires one integer window for both overlapping boots in the T17 source', () => {
  const original = { width: 1845, height: 3280 }
  const front: Region = { name: 'Front suede boot', role: 'subject', safetyClass: 'general',
    rect: { x: 0.171, y: 0.278, width: 0.5299999999999999, height: 0.28300000000000003 } }
  const rear: Region = { name: 'Rear suede boot', role: 'subject', safetyClass: 'general',
    rect: { x: 0.461, y: 0.283, width: 0.38399999999999995, height: 0.24900000000000005 } }
  assert.equal(cropCanFit(original, settings, [front]), true)
  assert.equal(cropCanFit(original, settings, [rear]), true)
  assert.equal(cropCanFit(original, settings, [front, rear]), false)
})

test('independently marked source silhouettes distinguish safe crane and ivory hatchback crops from five no-fit images', () => {
  const crane = [region('whole crane', [301, 717, 601, 1224])]
  const hatchback = [region('whole ivory hatchback with both bumpers', [216, 952, 709, 1137], 'automobile')]
  assert.deepEqual(cropSafety(source, settings, { left: 110, top: 300, width: 738, height: 1312 }, crane).map(entry => entry.retained), [1])
  assert.deepEqual(cropSafety(source, settings, { left: 95, top: 340, width: 738, height: 1312 }, hatchback).map(entry => entry.retained), [1])
  const cases = [
    [region('Shiba Inu including raised tail', [111, 784, 912, 1328])],
    [region('classic coupe including clipped bumpers', [0, 891, 941, 1193], 'automobile')],
    [region('maple branches and foliage', [12, 609, 941, 1408]), region('bonsai pot', [95, 1354, 647, 1482])],
    [region('fox', [93, 768, 422, 1349]), region('associated lantern', [566, 604, 871, 1365])],
    [region('dancer', [23, 656, 812, 1526]), region('silk ribbon', [570, 476, 933, 1048], 'critical')],
  ]
  assert.equal(cropCanFit(source, settings, crane), true)
  assert.equal(cropCanFit(source, settings, hatchback), true)
  for (const regions of cases) assert.equal(cropCanFit(source, settings, regions), false, regions.map(entry => entry.name).join(' and '))
})

test('discarded strips cover exactly the removed pixels and original strips include every outer edge', () => {
  const crop = { left: 95, top: 340, width: 738, height: 1312 }
  const strips = cropEvidenceStrips(source, crop)
  assert.deepEqual(strips.slice(0, 4), [
    { id: 'discard-top', rect: { left: 0, top: 0, width: 941, height: 340 } },
    { id: 'discard-bottom', rect: { left: 0, top: 1652, width: 941, height: 20 } },
    { id: 'discard-left', rect: { left: 0, top: 340, width: 95, height: 1312 } },
    { id: 'discard-right', rect: { left: 833, top: 340, width: 108, height: 1312 } },
  ])
  assert.deepEqual(cropEvidenceStrips(source), [
    { id: 'original-top', rect: { left: 0, top: 0, width: 941, height: 101 } },
    { id: 'original-bottom', rect: { left: 0, top: 1571, width: 941, height: 101 } },
    { id: 'original-left', rect: { left: 0, top: 0, width: 57, height: 1672 } },
    { id: 'original-right', rect: { left: 884, top: 0, width: 57, height: 1672 } },
  ])
  assert.deepEqual(strips.slice(4), cropEvidenceStrips(source))
  assert.ok(cropEvidenceStrips(source, { left: 0, top: 0, width: 738, height: 1312 }).every(({ rect }) => rect.width > 0 && rect.height > 0))
})
