/** Search contact sheets, local review concerns and visual search failure diagnostics. */
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { test } from 'node:test'
import sharp from 'sharp'
import { applyContactSheetCalibration, applyContactSheetStyleGate, composeSearchContactSheet, contactSheetStyleGateScore } from '../src/host/search-contact-sheet.ts'
import { rankSearchCandidates, searchCandidateEligible, searchEvidencePolicy, searchQualityPolicySchema, searchQualityV7Schema, searchQualityV8Schema, searchRankScore } from '../src/host/search-quality.ts'
import { contactSheetAxesSchema, contactSheetStyleGateSchema, decodeContactSheetCalibration, decodeContactSheetStyleGate, type ContactSheetStyleGateResult } from '../src/media/contact-sheet-calibration.ts'
import { MediaError } from '../src/media/errors.ts'
import { aestheticSearchReviewEvidenceSchema, searchReviewIssues } from '../src/media/search-review-evidence.ts'
import { UnsplashApi, UnsplashSourceProvider, type UnsplashTransport } from '../src/media/unsplash.ts'
import { assessmentSchema, recipeSchema } from '../src/shared/model.ts'

async function png(width: number, height: number, background: string) {
  const bytes = await sharp({ create: { width, height, channels: 3, background } }).png().toBuffer()
  return { bytes, mime: 'image/png' }
}

test('contact sheets stay within the image limits and letterbox the numbered candidate pixels', async () => {
  const [reference, wide, tall] = await Promise.all([png(60, 60, '#dd2222'), png(200, 50, '#00ff00'), png(50, 200, '#2222dd')])
  const candidates = [{ ...wide, imageVersionId: 'wide' }, { ...tall, imageVersionId: 'tall' }]
  const maxDimension = 320
  const baseline = await composeSearchContactSheet(reference, candidates, { maxDimension })
  const maxBytes = baseline.bytes.byteLength - 1
  const sheet = await composeSearchContactSheet(reference, candidates, { maxDimension, maxBytes })
  assert.ok(sheet.width <= maxDimension && sheet.height <= maxDimension)
  assert.ok(sheet.bytes.byteLength <= maxBytes)
  assert.equal(sheet.mime, 'image/jpeg')
  assert.equal(sheet.sheetDigest, createHash('sha256').update(sheet.bytes).digest('hex'))
  assert.deepEqual(sheet.slots, [{ slot: '#01', imageVersionId: 'wide' }, { slot: '#02', imageVersionId: 'tall' }])

  const { data, info } = await sharp(sheet.bytes).raw().toBuffer({ resolveWithObject: true })
  assert.equal(info.width, sheet.width)
  assert.equal(info.height, sheet.height)
  let left = info.width, right = -1, top = info.height, bottom = -1
  for (let y = 0; y < info.height; y++) {
    for (let x = 0; x < info.width; x++) {
      const offset = (y * info.width + x) * info.channels
      if (data[offset + 1]! >= 180 && data[offset]! <= 60 && data[offset + 2]! <= 60) {
        left = Math.min(left, x)
        right = Math.max(right, x)
        top = Math.min(top, y)
        bottom = Math.max(bottom, y)
      }
    }
  }
  assert.ok(left >= sheet.width / 2 && right >= left && bottom >= top && bottom < sheet.height / 2)
  const aspect = (right - left + 1) / (bottom - top + 1)
  assert.ok(aspect > 3.8 && aspect < 4.2, `Expected a 4:1 candidate, got ${aspect}`)
  await assert.rejects(composeSearchContactSheet(reference, candidates, { maxDimension: 160, maxBytes: 1 }), { code: 'invalid-input' })
})

const reason = 'Compared with the reference image.'
const a = { slot: '#01', imageVersionId: 'photo-a', tier: 'A', styleCoherence: 0.8, wallpaperCraft: 0.6, reason }
const b = { slot: '#02', imageVersionId: 'photo-b', tier: 'B', styleCoherence: 0.5, wallpaperCraft: 0.8, reason }
const c = { slot: '#03', imageVersionId: 'photo-c', tier: 'C', styleCoherence: 0.4, wallpaperCraft: 0.7, reason }
const d = { slot: '#04', imageVersionId: 'photo-d', tier: 'D', styleCoherence: 1, wallpaperCraft: 1, reason }
const slots = [a, b, c, d].map(({ slot, imageVersionId }) => ({ slot, imageVersionId }))
const summary = 'Comparative review of the finalists.'

test('calibration requires exactly one correctly identified result for every printed slot', () => {
  const result = { summary, items: [d, b, a, c] }
  assert.deepEqual(decodeContactSheetCalibration(result, slots), result)
  for (const wrongItems of [
    [a, b, c],
    [a, b, c, c],
    [{ ...a, slot: b.slot }, { ...b, slot: a.slot }, c, d],
    [a, b, c, { ...d, imageVersionId: 'unprinted' }],
    [a, b, c, { ...d, wallpaperCraft: 1.01 }],
    [a, b, c, { ...d, unknownField: true }],
  ]) {
    assert.throws(() => decodeContactSheetCalibration({ summary, items: wrongItems }, slots), { code: 'vision-invalid-response' })
  }
})

const quality = searchQualityV7Schema.parse({
  version: 7, candidateMultiplier: 3, boundaryScore: 0.75, maxBoundaryReviews: 10,
  preserveReferenceSubject: false, visualSeedLimit: 2, relatedSeedMinSimilarity: 0.6, relatedPerSeedLimit: 3,
  cropReadiness: { version: 'lockscreen-crop-v2', safeTopRatio: 0.3, targetAspectRatio: 0.56, directBonus: 0.08 },
  scopedUnreadableCriteria: true, contactSheetMaxCandidates: 4,
})

const base = { schemaVersion: 1, profileId: 'calibration-test', createdAt: '2026-12-01T00:00:00.000Z' }
const recipe = recipeSchema.parse({
  ...base, id: 'recipe', kind: 'recipe', visionRevision: 'fixture', model: 'fixture', vendorVersion: null,
  promptVersion: 'fixture', outputSchemaVersion: '1', preprocessingVersion: 'v1',
  referenceStrategy: { maxImages: 4, maxBytes: 2_000_000 }, preferenceScale: { min: 0, max: 1, weights: { lighting: 1 } },
  unknownPolicy: 'needs-review', tieBreak: 'stable-id',
})

test('calibration combines comparative and individual scores while excluding the D tier', () => {
  const candidates = [d, c, b, a].map(({ imageVersionId }, index) => assessmentSchema.parse({
    ...base, id: `assessment-${imageVersionId}`, kind: 'assessment', imageVersionId, runId: 'run', stage: 'final', releaseId: 'release',
    recipeId: recipe.id, reviewBundleId: `review-${imageVersionId}`, technicalStatus: 'completed', verdict: 'pass', ruleResults: [],
    cropPotential: imageVersionId === a.imageVersionId ? 'direct' : 'crop-candidate',
    preferenceScores: { lighting: [1, 0.8, 0.9, 0.5][index] }, data: {},
  }))
  assert.deepEqual(rankSearchCandidates(candidates, recipe, quality).map(item => item.imageVersionId), ['photo-d', 'photo-b', 'photo-c', 'photo-a'])
  const calibration = decodeContactSheetCalibration({ summary, items: [c, b, d, a] }, slots)
  const result = applyContactSheetCalibration(candidates, calibration, recipe, quality)
  assert.deepEqual(result.rankedSurvivors.map(item => item.imageVersionId), ['photo-a', 'photo-b', 'photo-c'])
  assert.deepEqual(result.excludedIds, ['photo-d'])
  assert.deepEqual(result.tiers, { 'photo-a': 'A', 'photo-b': 'B', 'photo-c': 'C', 'photo-d': 'D' })
  assert.deepEqual(Object.fromEntries(Object.entries(result.scores).map(([id, score]) => [id, score.toFixed(3)])), {
    'photo-a': '0.856', 'photo-b': '0.791', 'photo-c': '0.561',
  })
})

test('search qualification enforces the composition floor even with strong lighting', () => {
  const cropPolicy = { ...quality, rejectInfeasibleCrop: true, minCoreDimensionScore: 0.35 }
  const cropRecipe = { ...recipe, preferenceScale: { ...recipe.preferenceScale, weights: { lighting: 1, composition: 1 } } }
  const candidate = assessmentSchema.parse({
    ...base, id: 'assessment-photo', kind: 'assessment', imageVersionId: 'photo', runId: 'run', stage: 'final', releaseId: 'release',
    recipeId: recipe.id, reviewBundleId: 'review-photo', technicalStatus: 'completed', verdict: 'pass', ruleResults: [],
    cropPotential: 'crop-candidate', preferenceScores: { lighting: 0.95, composition: 0.29 }, data: {},
  })
  assert.equal(searchCandidateEligible(candidate, cropRecipe, cropPolicy), false)
  assert.equal(searchCandidateEligible({ ...candidate, preferenceScores: { lighting: 0.95, composition: 0.30 } }, cropRecipe, cropPolicy), true)
})

test('a scoped unreadable criterion is reported by rule while independent overlays still flag the image', () => {
  const unreadable = { kind: 'unreadable-criterion', ruleId: 'small-detail', observation: 'The texture is too small to resolve.' }
  const evidence = aestheticSearchReviewEvidenceSchema.parse({
    referenceComparisons: [],
    ruleAudits: [{ ruleId: 'small-detail', criteria: [{ criterion: 'Texture', status: 'unknown', observation: 'Detail is unreadable.' }], consistency: 'unknown', reason: 'Detail is unreadable.' }],
    imageConcerns: [unreadable, unreadable, { kind: 'observation', observation: 'The background is softly lit.' }],
  })
  const results = [{ ruleId: 'small-detail', status: 'unknown' }]
  const conflict = 'search-evidence-conflict:small-detail'
  const localized = 'search-unreadable-criterion:small-detail'
  assert.deepEqual(searchReviewIssues(evidence, results, searchEvidencePolicy(quality)), [conflict, localized])
  assert.deepEqual(searchReviewIssues(evidence, results, searchEvidencePolicy({ ...quality, scopedUnreadableCriteria: false })), [conflict, 'search-image-concern'])
  const overlay = aestheticSearchReviewEvidenceSchema.parse({ ...evidence, imageConcerns: [...evidence.imageConcerns, { kind: 'overlay', observation: 'A watermark covers the corner.' }] })
  assert.deepEqual(searchReviewIssues(overlay, results, searchEvidencePolicy(quality)), [conflict, localized, 'search-image-concern'])
})

const bounds = { maxBytes: 1_000_000, timeoutMs: 10_000, maxRedirects: 2 }
const image = { bytes: new Uint8Array([1]), mime: 'image/png' }
const steps = ['upload-grant', 's3-upload', 'create-session', 'fetch-results'] as const
type VisualStep = typeof steps[number]

function visualSource(failingStep: VisualStep, failure: Error, calls: VisualStep[]) {
  const run = (step: VisualStep, value: unknown) => {
    calls.push(step)
    if (step === failingStep) throw failure
    return value
  }
  const key = 'synthetic-upload-key'
  const transport: UnsplashTransport = {
    async request(path) {
      if (path === '/search/by_image/upload') return run('upload-grant', { method: 'POST', url: 'https://searched-images.s3.us-west-2.amazonaws.com/', fields: { key } })
      assert.equal(path, '/search/by_image/synthetic-session')
      return run('fetch-results', { results: [] })
    },
    async uploadPresigned() { run('s3-upload', undefined); return `<Key>${key}</Key>` },
    async postJson() { return run('create-session', { uuid: 'synthetic-session' }) },
  }
  return new UnsplashSourceProvider(new UnsplashApi(transport))
}

for (const [index, step] of steps.entries()) {
  test(`visual search labels ${step} failures and retains safe media error fields`, async () => {
    const calls: VisualStep[] = []
    const diagnostic = new MediaError('source-request-timeout', 'gallery', true, 'The provider timed out.', 'Check the connection and retry.')
    await assert.rejects(visualSource(step, diagnostic, calls).searchByImage(image, 20, bounds), {
      code: diagnostic.code, stage: diagnostic.stage, retryable: diagnostic.retryable,
      safeMessage: `[visual-search:${step}] ${diagnostic.safeMessage}`, suggestedAction: diagnostic.suggestedAction,
    })
    assert.deepEqual(calls, steps.slice(0, index + 1))

    const secret = 'synthetic-cookie-and-signed-payload'
    await assert.rejects(visualSource(step, new Error(secret), []).searchByImage(image, 20, bounds), error => {
      assert.ok(error instanceof MediaError)
      assert.equal(error.code, 'source-protocol-error')
      assert.equal(error.retryable, false)
      assert.equal(error.safeMessage, `[visual-search:${step}] Unsplash returned an unexpected visual search response.`)
      assert.ok(!String(error.stack).includes(secret) && !JSON.stringify(error).includes(secret))
      return true
    })
  })
}

const matchingAxes = contactSheetAxesSchema.parse({
  viewpointAndMedium: 'match', subjectScaleAndVisibility: 'match',
  spatialAndSceneStructure: 'match', lightingPaletteAndCraft: 'match',
})
const fitItem: ContactSheetStyleGateResult['items'][number] = {
  slot: '#01', imageVersionId: 'fit', candidateVisualSummary: 'A distant skyline under soft blue lighting.',
  axes: matchingAxes, hasBlockingDefect: false, blockingDefectNote: null,
  verdict: 'fit', styleCoherence: 0.8, wallpaperCraft: 0.6, reason,
}
const styleQuality = searchQualityV8Schema.parse({ ...quality, version: 8, contactSheetProtocol: 'style-gate-v2' })

function styleAssessment(imageVersionId: string, lighting = 0.5) {
  return assessmentSchema.parse({
    ...base, id: `assessment-${imageVersionId}`, kind: 'assessment', imageVersionId, runId: 'run', stage: 'final', releaseId: 'release',
    recipeId: recipe.id, reviewBundleId: `review-${imageVersionId}`, technicalStatus: 'completed', verdict: 'pass', ruleResults: [],
    cropPotential: 'direct', preferenceScores: { lighting }, data: {},
  })
}

test('style membership output trims text and requires strict fields, finite scores and consistent defect notes', () => {
  const parsed = contactSheetStyleGateSchema.parse({
    summary: ` ${summary} `,
    items: [{ ...fitItem, slot: ' #01 ', imageVersionId: ' fit ', candidateVisualSummary: ' skyline ', reason: ' comparison ' }],
  })
  assert.equal(parsed.summary, summary)
  assert.deepEqual(parsed.items[0], { ...fitItem, candidateVisualSummary: 'skyline', reason: 'comparison' })
  for (const patch of [
    { slot: ' ' }, { imageVersionId: '' }, { candidateVisualSummary: ' ' }, { candidateVisualSummary: 'x'.repeat(201) },
    { reason: ' ' }, { reason: 'x'.repeat(301) }, { wallpaperCraft: Infinity }, { styleCoherence: NaN },
    { wallpaperCraft: -0.01 }, { styleCoherence: 1.01 }, { verdict: 'A' }, { tier: 'A' },
    { hasBlockingDefect: true }, { blockingDefectNote: 'a defect' },
    { hasBlockingDefect: true, blockingDefectNote: ' ' }, { hasBlockingDefect: true, blockingDefectNote: 'x'.repeat(241) },
    { axes: { ...matchingAxes, lightingPaletteAndCraft: 'near' } },
    { axes: { ...matchingAxes, extraAxis: 'match' } },
    { axes: { viewpointAndMedium: 'match' } },
  ]) assert.equal(contactSheetStyleGateSchema.safeParse({ summary, items: [{ ...fitItem, ...patch }] }).success, false)
  for (const raw of [
    { summary: ' ', items: [fitItem] }, { summary: 'x'.repeat(601), items: [fitItem] },
    { summary, items: [] }, { summary, items: Array.from({ length: 25 }, () => fitItem) },
    { summary, items: [fitItem], nestedReview: {} },
  ]) assert.equal(contactSheetStyleGateSchema.safeParse(raw).success, false)
  assert.equal(contactSheetStyleGateSchema.safeParse({ summary, items: [{ ...fitItem, hasBlockingDefect: true, blockingDefectNote: 'Watermark.' }] }).success, true)
})

test('style membership decoding requires a complete unique slot and image bijection and retains retry diagnostics', () => {
  const second = { ...fitItem, slot: '#02', imageVersionId: 'second' }
  const expected = [fitItem, second].map(({ slot, imageVersionId }) => ({ slot, imageVersionId }))
  const raw = { summary, items: [second, fitItem] }
  assert.deepEqual(decodeContactSheetStyleGate(raw, expected), raw)
  for (const [items, expectedSlots] of [
    [[fitItem], expected], [[fitItem, fitItem], expected],
    [[fitItem, { ...second, imageVersionId: 'fit' }], expected],
    [[{ ...fitItem, slot: '#02' }, { ...second, slot: '#01' }], expected],
    [[fitItem, { ...second, imageVersionId: 'unexpected' }], expected],
    [[fitItem, second], [expected[0]!, expected[0]!]],
    [[fitItem, second], [expected[0]!, { slot: '#02', imageVersionId: 'fit' }]],
    [[fitItem], []], [[{ ...fitItem, slot: ' ' }], [{ slot: ' ', imageVersionId: 'fit' }]],
  ] as const) {
    const output = { summary, items }
    assert.throws(() => decodeContactSheetStyleGate(output, expectedSlots), error => {
      assert.ok(error instanceof MediaError)
      assert.equal(error.code, 'vision-invalid-output')
      assert.equal(error.stage, 'reviewing')
      assert.equal(error.retryable, true)
      assert.equal(error.diagnostics?.modelOutput, output)
      assert.ok(error.diagnostics!.issues.length > 0)
      return true
    })
  }
  assert.throws(() => decodeContactSheetStyleGate({ summary, items: [{ ...fitItem, styleCoherence: 2 }] }, [fitItem]), error => {
    assert.ok(error instanceof MediaError)
    assert.ok(error.diagnostics!.issues.includes('too_big:items.0.styleCoherence'))
    return true
  })
})

test('style membership excludes compromises, uncertainty, mismatches and contradictory fits before scores', () => {
  const reviews: ContactSheetStyleGateResult['items'] = [
    fitItem,
    { ...fitItem, slot: '#02', imageVersionId: 'partial-fit', axes: { ...matchingAxes, subjectScaleAndVisibility: 'partial' } },
    { ...fitItem, slot: '#03', imageVersionId: 'compromise', verdict: 'compromise' },
    { ...fitItem, slot: '#04', imageVersionId: 'mismatch', verdict: 'mismatch' },
    { ...fitItem, slot: '#05', imageVersionId: 'unknown', verdict: 'unknown' },
    { ...fitItem, slot: '#06', imageVersionId: 'false-fit-mismatch', axes: { ...matchingAxes, viewpointAndMedium: 'mismatch' } },
    { ...fitItem, slot: '#07', imageVersionId: 'false-fit-unknown', axes: { ...matchingAxes, spatialAndSceneStructure: 'unknown' } },
    { ...fitItem, slot: '#08', imageVersionId: 'false-fit-defect', hasBlockingDefect: true, blockingDefectNote: 'A large watermark.' },
    { ...fitItem, slot: '#09', imageVersionId: 'false-fit-both', axes: { ...matchingAxes, lightingPaletteAndCraft: 'unknown' }, hasBlockingDefect: true, blockingDefectNote: 'Broken stitching.' },
  ]
  const candidates = reviews.map(item => styleAssessment(item.imageVersionId, item.verdict === 'fit' && item.imageVersionId === 'fit' ? 0.1 : 1))
  const highBonusQuality = { ...styleQuality, cropReadiness: { ...styleQuality.cropReadiness!, directBonus: 1000 } }
  const highBaseRecipe = { ...recipe, preferenceScale: { ...recipe.preferenceScale, max: 0.001 } }
  assert.ok(searchRankScore(candidates[2]!, highBaseRecipe, highBonusQuality) >= 2000)
  const result = applyContactSheetStyleGate(candidates, { summary, items: reviews }, highBaseRecipe, highBonusQuality)
  assert.deepEqual(result.rankedSurvivors.map(item => item.imageVersionId), ['partial-fit', 'fit'])
  assert.deepEqual(Object.keys(result.scores).sort(), ['fit', 'partial-fit'])
  assert.deepEqual(result.excludedIds, reviews.slice(2).map(item => item.imageVersionId))
  assert.equal(result.verdicts['false-fit-mismatch'], 'mismatch')
  assert.equal(result.verdicts['false-fit-unknown'], 'unknown')
  assert.equal(result.verdicts['false-fit-defect'], 'mismatch')
  assert.equal(result.verdicts['false-fit-both'], 'mismatch')
  assert.deepEqual(result.items['false-fit-mismatch'], {
    ...reviews[5], modelVerdict: 'fit', effectiveVerdict: 'mismatch', axisContradiction: true,
  })
  assert.equal(result.items['false-fit-defect']!.axisContradiction, true)
  assert.equal(result.items['compromise']!.modelVerdict, 'compromise')
  assert.equal(result.items['partial-fit']!.effectiveVerdict, 'fit')
  assert.throws(() => applyContactSheetStyleGate([], { summary, items: [fitItem] }, recipe, styleQuality), { code: 'invalid-input' })
})

test('style membership ranks effective fits by calibrated score, base score, then stable image identity', () => {
  assert.equal(contactSheetStyleGateScore(fitItem, 0.5, 0.08).toFixed(3), '0.706')
  const items = ['b', 'c', 'a'].map((imageVersionId, index) => ({
    ...fitItem, imageVersionId, slot: `#0${index + 1}`, styleCoherence: imageVersionId === 'c' ? 0 : 1,
    wallpaperCraft: imageVersionId === 'c' ? 0 : 1,
  }))
  const candidates = items.map(item => styleAssessment(item.imageVersionId, item.imageVersionId === 'c' ? 1 : 0))
  assert.deepEqual(applyContactSheetStyleGate(candidates, { summary, items }, recipe, styleQuality).rankedSurvivors.map(item => item.imageVersionId), ['a', 'b', 'c'])
  const tieItems = ['a', 'b'].map((imageVersionId, index) => ({
    ...fitItem, imageVersionId, slot: `#0${index + 1}`, styleCoherence: imageVersionId === 'a' ? 1 : 0,
    wallpaperCraft: imageVersionId === 'a' ? 1 : 0,
  }))
  const tieCandidates = [styleAssessment('a', 0), styleAssessment('b', 1)]
  const tieRecipe = { ...recipe, preferenceScale: { ...recipe.preferenceScale, min: 0, max: 2 / 3 } }
  assert.deepEqual(applyContactSheetStyleGate(tieCandidates, { summary, items: tieItems }, tieRecipe, styleQuality).rankedSurvivors.map(item => item.imageVersionId), ['b', 'a'])
})

test('version 8 retains subject, evidence and crop policies and requires its frozen protocol', () => {
  assert.deepEqual(searchQualityPolicySchema.parse(styleQuality), styleQuality)
  assert.equal(searchQualityPolicySchema.safeParse({ ...quality, version: 8 }).success, false)
  assert.equal(searchQualityV8Schema.safeParse({ ...styleQuality, contactSheetMaxCandidates: 0 }).success, false)
  assert.equal(searchQualityV7Schema.safeParse({ ...quality, contactSheetMaxCandidates: 0 }).success, true)
  assert.equal(searchQualityV8Schema.safeParse({ ...styleQuality, contactSheetProtocol: 'legacy' }).success, false)
  assert.deepEqual(searchEvidencePolicy(styleQuality), { evidenceVersion: 3, referenceSubjectPolicy: 'task-only', scopeUnreadableCriteria: true })
  assert.deepEqual(searchEvidencePolicy({ ...styleQuality, preserveReferenceSubject: true }), { evidenceVersion: 4, referenceSubjectPolicy: 'match-reference', scopeUnreadableCriteria: true })
  const candidate = styleAssessment('fit')
  assert.equal(searchCandidateEligible(candidate, recipe, { ...styleQuality, preserveReferenceSubject: true }), false)
  assert.equal(searchRankScore(candidate, recipe, styleQuality), 0.58)
})

test('one-candidate sheets require explicit opt-in while legacy composition requires two', async () => {
  const reference = await png(30, 30, '#dd2222'), candidate = { ...await png(20, 40, '#22dd22'), imageVersionId: 'single' }
  await assert.rejects(composeSearchContactSheet(reference, [candidate], { maxDimension: 320 }), { code: 'invalid-input' })
  const sheet = await composeSearchContactSheet(reference, [candidate], { maxDimension: 320, minCandidates: 1 })
  assert.deepEqual(sheet.slots, [{ slot: '#01', imageVersionId: 'single' }])
  assert.equal(sheet.mime, 'image/jpeg')
  assert.ok(sheet.width <= 320 && sheet.height <= 320)
  await assert.rejects(composeSearchContactSheet(reference, [], { minCandidates: 1 }), { code: 'invalid-input' })
})

test('all 2048 axis, defect and verdict combinations enforce absolute style membership', () => {
  const statuses = ['match', 'partial', 'mismatch', 'unknown'] as const
  const verdicts = ['fit', 'compromise', 'mismatch', 'unknown'] as const
  let checked = 0
  for (const viewpointAndMedium of statuses) for (const subjectScaleAndVisibility of statuses)
    for (const spatialAndSceneStructure of statuses) for (const lightingPaletteAndCraft of statuses)
      for (const hasBlockingDefect of [false, true]) for (const verdict of verdicts) {
        const axes = { viewpointAndMedium, subjectScaleAndVisibility, spatialAndSceneStructure, lightingPaletteAndCraft }
        const item = { ...fitItem, axes, verdict, hasBlockingDefect, blockingDefectNote: hasBlockingDefect ? 'Visible blocking defect.' : null }
        const decoded = decodeContactSheetStyleGate({ summary, items: [item] }, [fitItem])
        const result = applyContactSheetStyleGate([styleAssessment('fit', 1)], decoded, recipe, styleQuality)
        const mismatch = hasBlockingDefect || Object.values(axes).includes('mismatch')
        const unknown = Object.values(axes).includes('unknown')
        const effective = verdict === 'fit' ? mismatch ? 'mismatch' : unknown ? 'unknown' : 'fit' : verdict
        assert.equal(result.verdicts.fit, effective)
        assert.equal(result.items.fit!.axisContradiction, verdict === 'fit' && (mismatch || unknown))
        assert.equal(result.rankedSurvivors.length, effective === 'fit' ? 1 : 0)
        assert.equal(Object.hasOwn(result.scores, 'fit'), effective === 'fit')
        assert.deepEqual(result.excludedIds, effective === 'fit' ? [] : ['fit'])
        checked++
      }
  assert.equal(checked, 2048)
})

test('contact sheets accept 24 unique images and reject invalid counts, limits and corrupt pixels', async () => {
  const reference = await png(16, 16, '#336699')
  const candidates = Array.from({ length: 24 }, (_, index) => ({ ...reference, imageVersionId: `candidate-${index}` }))
  const sheet = await composeSearchContactSheet(reference, candidates, { maxDimension: 320 })
  assert.equal(sheet.slots.length, 24)
  const items = sheet.slots.map(slot => ({ ...fitItem, ...slot }))
  assert.equal(decodeContactSheetStyleGate({ summary, items }, sheet.slots).items.length, 24)
  for (const invalid of [candidates.concat({ ...reference, imageVersionId: 'overflow' }), [candidates[0]!, candidates[0]!]]) {
    await assert.rejects(composeSearchContactSheet(reference, invalid), { code: 'invalid-input' })
  }
  for (const options of [{ maxDimension: 159 }, { maxBytes: 0 }]) {
    await assert.rejects(composeSearchContactSheet(reference, candidates.slice(0, 2), options), { code: 'invalid-input' })
  }
  await assert.rejects(composeSearchContactSheet({ bytes: new Uint8Array([0, 1, 2]), mime: 'image/png' }, candidates.slice(0, 2)))
})

test('style gate ranking and retained evidence are invariant to candidate and output order', () => {
  const candidates = ['a', 'b', 'c', 'd'].map((id, index) => styleAssessment(id, index / 3))
  const items = candidates.map((candidate, index) => ({ ...fitItem, slot: `#0${index + 1}`, imageVersionId: candidate.imageVersionId, styleCoherence: index / 3, wallpaperCraft: 1 - index / 3 }))
  const baseline = applyContactSheetStyleGate(candidates, { summary, items }, recipe, styleQuality)
  for (let offset = 0; offset < items.length; offset++) {
    const rotated = [...items.slice(offset), ...items.slice(0, offset)]
    const result = applyContactSheetStyleGate([...candidates].reverse(), { summary, items: rotated }, recipe, styleQuality)
    assert.deepEqual(result.scores, baseline.scores)
    assert.deepEqual(result.items, baseline.items)
    assert.deepEqual(result.verdicts, baseline.verdicts)
    assert.deepEqual(result.rankedSurvivors, baseline.rankedSurvivors)
  }
})

test('valid zero weights, score endpoints and direct bonuses affect only fit ordering', () => {
  const zeroRecipe = recipeSchema.parse({ ...recipe, preferenceScale: { ...recipe.preferenceScale, weights: {} } })
  for (const directBonus of [0, 0.08]) for (const score of [0, 1]) {
    const policy = searchQualityV8Schema.parse({ ...styleQuality, cropReadiness: { ...styleQuality.cropReadiness!, directBonus } })
    const result = applyContactSheetStyleGate([styleAssessment('fit', score)], { summary, items: [{ ...fitItem, styleCoherence: score, wallpaperCraft: score }] }, zeroRecipe, policy)
    assert.equal(result.scores.fit, contactSheetStyleGateScore({ styleCoherence: score, wallpaperCraft: score }, 0, directBonus))
    assert.equal(result.rankedSurvivors.length, 1)
  }
})
