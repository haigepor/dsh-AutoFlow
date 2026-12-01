/** Real saved source observations replay without another model call or a changed historical plan. */
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import { wallpaperPlanSchema, wallpaperSettingsSchema } from '../src/shared/wallpaper.ts'
import { fitWallpaperPlacement, wallpaperGeometry, wallpaperPracticalRegionBoundary } from '../src/shared/wallpaper-geometry.ts'
import { completeCanvasWallpaperPrompts, wallpaperExpansionPreviewPrompt, wallpaperCategoryExpansionPreviewPrompt, wallpaperFixedPlacementExpansionPreviewPrompt, wallpaperIdentityExpansionPreviewPrompt, wallpaperGenerationSafetyInstructions, wallpaperCanvasProtocol } from '../src/shared/wallpaper-prompts.ts'
import { cropSafety, findSafeWallpaperCrop } from '../src/host/crop-test-geometry.ts'
import { preparationPlacementChecks } from '../src/host/wallpaper-preparation-placement.ts'
import { wallpaperUsableReviewSkill, wallpaperUsableReviewSkillV1 } from '../src/shared/wallpaper-preparation-role-skills.ts'

const recorded = JSON.parse(await readFile(new URL('./fixtures/wallpaper-penguin-source-recorded.json', import.meta.url), 'utf8'))
const source = { width: 1845, height: 3280 }
const previous = wallpaperSettingsSchema.parse(recorded.settings)
const current = wallpaperSettingsSchema.parse({ ...previous, compositionPolicy: { version: 'category-aware-v1' } })
const plan = wallpaperPlanSchema.parse(recorded.plan)

test('current review coordinates belong to the final image while earlier role text remains readable', () => {
  const balanced = wallpaperSettingsSchema.parse({ ...current, compositionPolicy: { version: 'category-aware-v2' } })
  const review = completeCanvasWallpaperPrompts(balanced, true, true, true).review
  assert.equal(wallpaperUsableReviewSkill.name, 'visual-wallpaper-usable-review-v3')
  assert.equal(wallpaperUsableReviewSkillV1.name, 'visual-wallpaper-usable-review-v1')
  assert(review.text.includes(wallpaperUsableReviewSkill.content))
  assert.match(review.text, /第一张actual-wallpaper的完整画布/)
  assert.match(review.text, /不能把原图坐标填到output或actualLayout/)
  assert(!wallpaperUsableReviewSkillV1.content.includes('第一张actual-wallpaper的完整画布'))
})

test('the same confirmed penguin and glass become larger without changing source facts or historical placement', () => {
  const frozen = structuredClone(plan)
  assert.deepEqual(fitWallpaperPlacement(source, plan, previous, 'subject-first-v2', [], previous.sourceIntentPolicy), plan.placement)
  const placement = fitWallpaperPlacement(source, plan, current, 'subject-first-v2', [], current.sourceIntentPolicy)
  assert.ok(placement.scale > plan.placement.scale * 1.3, 'Relaxing only non-vehicle guide edges frees useful subject size')
  const geometry = wallpaperGeometry(source, { ...plan, placement }, current, current.sourceIntentPolicy)
  assert.deepEqual(geometry.checks, [])
  assert.deepEqual(preparationPlacementChecks(geometry, current, plan.regions), [])
  assert(geometry.regions.every(region => region.top >= current.safe.top && region.left >= 0
    && region.left + region.width <= current.width && region.top + region.height <= current.height))
  assert(geometry.regions.some(region => region.top + region.height > current.safe.top + current.safe.height))
  assert.deepEqual(plan, frozen)
})

test('model composition preference changes group scale without changing relative source proportions', () => {
  const choose = (fillRatio: number) => fitWallpaperPlacement(source, { ...plan, composition: { fillRatio, reason: 'Use a readable foreground group and retain the rainy-window context.' } }, current, 'subject-first-v2', [], current.sourceIntentPolicy)
  const moderate = choose(0.75), prominent = choose(0.98)
  assert(prominent.scale > moderate.scale)
  for (const placement of [moderate, prominent]) {
    assert.deepEqual(wallpaperGeometry(source, { ...plan, placement }, current, current.sourceIntentPolicy).checks, [])
    assert.deepEqual(plan.objectRoles, recorded.plan.objectRoles)
  }
})

test('a confirmed protruding accessory cannot enter the strict top area even when the main body fits', () => {
  const placement = fitWallpaperPlacement(source, plan, current, 'subject-first-v2', [], current.sourceIntentPolicy)
  const accessory = wallpaperPlanSchema.parse({ ...plan, objectRoles: plan.objectRoles?.map(object => object.entityId === 'pink-dessert-goblet'
    ? { ...object, sourceIntent: { ...object.sourceIntent, visibleAccessoryExtent: { x: 0.55, y: 0.01, width: 0.05, height: 0.15 } } } : object) })
  assert(wallpaperGeometry(source, { ...accessory, placement }, current, current.sourceIntentPolicy).checks
    .some(check => check.startsWith('safe-top-overlap:')))
  const fitted = fitWallpaperPlacement(source, accessory, current, 'subject-first-v2', [], current.sourceIntentPolicy)
  assert.deepEqual(wallpaperGeometry(source, { ...accessory, placement: fitted }, current, current.sourceIntentPolicy).checks, [])
})

test('non-vehicle safe-side overflow is advisory, while top overlap and real canvas truncation still block', () => {
  const region = { name: 'Portrait and visible hand', role: 'subject' as const, safetyClass: 'general' as const,
    left: 40, top: current.safe.top, width: 1720, height: 2000 }
  assert.deepEqual(wallpaperPracticalRegionBoundary(region, current)?.hard, [])
  assert.deepEqual(wallpaperPracticalRegionBoundary({ ...region, role: 'critical' }, current)?.hard, [])
  assert(wallpaperPracticalRegionBoundary(region, current)?.warnings.includes(`composition-guide-outside:${region.name}`))
  assert(wallpaperPracticalRegionBoundary({ ...region, top: current.safe.top - 1 }, current)?.hard.includes(`safe-top-overlap:${region.name}`))
  assert(wallpaperPracticalRegionBoundary({ ...region, left: -1 }, current)?.hard.includes(`clipped:${region.name}`))
  assert(wallpaperPracticalRegionBoundary({ ...region, top: 1500 }, current)?.hard.includes(`clipped:${region.name}`))
  assert(wallpaperPracticalRegionBoundary(region, previous)?.hard.length)
})

test('vehicle bumpers, wheels and mixed-scene vehicle regions keep all four strict safe edges', () => {
  const inside = { name: 'Complete automobile', role: 'subject' as const, safetyClass: 'automobile' as const,
    left: current.safe.left, top: current.safe.top, width: current.safe.width, height: current.safe.height }
  assert.deepEqual(wallpaperPracticalRegionBoundary(inside, current)?.hard, [])
  for (const excess of [{ left: inside.left - 1 }, { top: inside.top - 1 }, { width: inside.width + 1 }, { height: inside.height + 1 }]) {
    assert(wallpaperPracticalRegionBoundary({ ...inside, ...excess }, current)?.hard.includes(`automobile-outside:${inside.name}`))
  }
  const mixed = wallpaperPlanSchema.parse({ ...plan, objectRoles: plan.objectRoles?.map((object, index) => index === 0 ? { ...object, safetyClass: 'automobile' } : object),
    regions: plan.regions.map((region, index) => index === 0 ? { ...region, safetyClass: 'automobile' } : region) })
  const placement = fitWallpaperPlacement(source, mixed, current, 'subject-first-v2', [], current.sourceIntentPolicy)
  const geometry = wallpaperGeometry(source, { ...mixed, placement }, current, current.sourceIntentPolicy)
  assert.deepEqual(geometry.checks, [])
  const car = geometry.regions.find(region => region.safetyClass === 'automobile')
  assert(car)
  assert(car.left >= current.safe.left && car.top >= current.safe.top && car.left + car.width <= current.safe.left + current.safe.width
    && car.top + car.height <= current.safe.top + current.safe.height)
})

test('crop feasibility follows category limits and never trades away the top or source completeness', () => {
  const region = { name: 'Person', role: 'subject' as const, safetyClass: 'general' as const, rect: { x: 0.04, y: 0.4, width: 0.9, height: 0.5 } }
  const crop = { left: 0, top: 0, width: source.width, height: source.height }
  const [safety] = cropSafety(source, current, crop, [region])
  assert(safety)
  assert.equal(safety.retained, 1)
  assert.deepEqual(findSafeWallpaperCrop(source, current, [region]), crop)
  assert.equal(findSafeWallpaperCrop(source, current, [{ ...region, safetyClass: 'automobile' }]), undefined)
  assert.equal(findSafeWallpaperCrop(source, current, [{ ...region, rect: { ...region.rect, y: 0 } }]), undefined)
})

test('new prompt and Skill rules replace the non-vehicle area quota while old prompt snapshots remain available', () => {
  const old = completeCanvasWallpaperPrompts(previous, true, true, true)
  const next = completeCanvasWallpaperPrompts(current, true, true, true)
  assert.equal(old.plan.version, 'wallpaper-plan-v13')
  assert.equal(next.plan.version, 'wallpaper-plan-v14')
  assert.equal(next.outpaint.version, 'wallpaper-outpaint-v7')
  assert.deepEqual(wallpaperCanvasProtocol(next.outpaint.version), { singleCanvas: true, opaqueCanvas: true, protectedContext: true })
  assert.deepEqual(wallpaperCanvasProtocol('wallpaper-outpaint-v5'), { singleCanvas: true, opaqueCanvas: false, protectedContext: true })
  assert.deepEqual(wallpaperCanvasProtocol('wallpaper-outpaint-v4'), { singleCanvas: false, opaqueCanvas: false, protectedContext: true })
  assert.match(old.plan.text, /核心体量至少97%/)
  assert.doesNotMatch(next.plan.text, /核心体量至少97%/)
  assert.match(next.plan.text, /composition/)
  assert.match(next.plan.text, /真人/)
  assert.match(next.plan.text, /汽车.*100%/)
  assert.match(next.outpaint.text, /不重新识别后覆盖范围/)
  assert.equal(wallpaperCategoryExpansionPreviewPrompt.version, 'wallpaper-expansion-preview-placement-v4')
  assert.match(wallpaperCategoryExpansionPreviewPrompt.text, /可以越出参考线但完整留在真实画布/)
  assert.doesNotMatch(wallpaperCategoryExpansionPreviewPrompt.text, /安全区只是不得越过的限制/)
  assert.match(wallpaperExpansionPreviewPrompt.text, /安全区只是不得越过的限制/)
})

test('bottom-balanced placement lifts the group while retaining useful size and the complete confirmed source outlines', () => {
  const balanced = wallpaperSettingsSchema.parse({ ...current, compositionPolicy: { ...current.compositionPolicy, version: 'category-aware-v2' } })
  const before = fitWallpaperPlacement(source, plan, current, 'subject-first-v2', [], current.sourceIntentPolicy)
  const placement = fitWallpaperPlacement(source, plan, balanced, 'subject-first-v2', [], balanced.sourceIntentPolicy)
  const geometry = wallpaperGeometry(source, { ...plan, placement }, balanced, balanced.sourceIntentPolicy)
  const beforeGeometry = wallpaperGeometry(source, { ...plan, placement: before }, current, current.sourceIntentPolicy)
  assert(Math.max(...geometry.regions.map(region => region.top + region.height)) < Math.max(...beforeGeometry.regions.map(region => region.top + region.height)))
  assert(placement.scale > plan.placement.scale * 1.2, 'The adjustment does not return to the old undersized subject')
  assert(geometry.regions.every(region => region.top >= balanced.safe.top
    && region.top + region.height <= balanced.safe.top + balanced.safe.height + balanced.bottomOverflow))
  assert.deepEqual(geometry.checks, [])
  assert.deepEqual(plan.objectRoles, recorded.plan.objectRoles)
  const prompts = completeCanvasWallpaperPrompts(balanced, true, true, true)
  assert.equal(prompts.plan.version, 'wallpaper-plan-v16')
  assert.match(prompts.plan.text, /focalSubject/)
  assert.match(prompts.plan.text, /唯一视觉主角/)
  assert.match(prompts.plan.text, /不填sourceExtrema/)
  assert.match(prompts.plan.text, /两支靠近且醒目的口红/)
  assert.equal(prompts.outpaint.version, 'wallpaper-outpaint-v9')
  assert.deepEqual(wallpaperCanvasProtocol(prompts.outpaint.version), { singleCanvas: true, opaqueCanvas: true, protectedContext: true })
  assert.match(prompts.plan.text, /优先把整组上移/)
  assert.equal(wallpaperFixedPlacementExpansionPreviewPrompt.version, 'wallpaper-expansion-preview-placement-v6')
  assert.equal(wallpaperIdentityExpansionPreviewPrompt.version, 'wallpaper-expansion-preview-placement-v7')
  assert.match(wallpaperIdentityExpansionPreviewPrompt.text, /只核对原貌，不提供新构图/)
  assert.doesNotMatch(wallpaperIdentityExpansionPreviewPrompt.text, /图1是本次唯一参考/)
  assert.equal(wallpaperFixedPlacementExpansionPreviewPrompt.text, wallpaperCategoryExpansionPreviewPrompt.text)
  assert.doesNotMatch(wallpaperFixedPlacementExpansionPreviewPrompt.text, /图1已经将整组上移/)
  assert.doesNotMatch(wallpaperGenerationSafetyInstructions(balanced), /优先把整组上移/)
  assert.doesNotMatch(prompts.outpaint.text, /优先把整组上移/)
  assert.match(prompts.outpaint.text, /已经由Host完成/)
  assert.deepEqual(wallpaperCanvasProtocol('wallpaper-outpaint-v8'), { singleCanvas: true, opaqueCanvas: true, protectedContext: true })
})

test('the preferred bottom limit remains an aesthetic warning while the top and real canvas remain hard limits', () => {
  const balanced = wallpaperSettingsSchema.parse({ ...current, compositionPolicy: { version: 'category-aware-v2' } })
  const region = { name: 'Visible body', role: 'subject' as const, safetyClass: 'general' as const, left: 300, top: 1056, width: 1000, height: 1800 }
  const result = wallpaperPracticalRegionBoundary(region, balanced)
  assert.deepEqual(result?.hard, [])
  assert(result?.warnings.includes('composition-bottom-low:Visible body'))
  assert(wallpaperPracticalRegionBoundary({ ...region, top: 1031 }, balanced)?.hard.length)
  assert(wallpaperPracticalRegionBoundary({ ...region, top: 1500 }, balanced)?.hard.length)
})
