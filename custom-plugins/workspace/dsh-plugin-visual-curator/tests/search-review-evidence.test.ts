/** Search evidence rejects unsupported labels and preserves every original reference. */
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { test } from 'node:test'
import sharp from 'sharp'
import { z } from 'zod'
import { decodeVisionReview, decodeVisionScreening, visionReviewSchema, type VisionInput } from '../src/media/vision.ts'
import { searchReviewEvidenceSchema, classifiedSearchReviewEvidenceSchema, aestheticSearchReviewEvidenceSchema, searchReviewIssues } from '../src/media/search-review-evidence.ts'
import { referenceImages } from '../src/host/review.ts'
import { serviceFixture } from './helpers/service-fixture.ts'

const input: VisionInput = { requestId: 'search-evidence', taskBrief: 'Use the frozen style.', promptVersion: 'visual-curator-rules-v3', searchReview: { phase: 'initial' }, stage: 'final', rules: [{ ruleId: 'near-vehicle', statement: 'A clear near-field vehicle and layered mountains.', dimension: 'depth', stage: 'final', strength: 'preferred' }], images: ['candidate', 'a', 'b', 'c', 'd'].map(imageVersionId => ({ imageVersionId, digest: 'fixture', mime: 'image/png', role: imageVersionId, bytes: new Uint8Array([1]) })) }
function response() {
  return { ruleResults: [{ ruleId: 'near-vehicle', status: 'satisfied', source: 'inferred', reason: 'Clear water substitutes for the absent vehicle.', evidenceImageVersionIds: ['candidate'] }], subjectFocus: [], taskRelevance: 'relevant', cropPotential: 'unknown', preferenceScores: [{ dimension: 'depth', score: 0.9 }], searchEvidence: { referenceComparisons: ['a', 'b', 'c', 'd'].map(imageVersionId => ({ imageVersionId, observation: 'Actual full-frame comparison.' })), ruleAudits: [{ ruleId: 'near-vehicle', criteria: [{ criterion: 'near-field vehicle', status: 'violated', observation: 'There is no vehicle.' }, { criterion: 'layered mountains', status: 'satisfied', observation: 'Mountains are visible.' }], consistency: 'consistent', reason: 'A substituted object does not satisfy the named vehicle.' }], imageConcerns: [] } }
}

test('a positive label cannot override a failed clause, a contradictory audit or a visible inspection concern', () => {
  const raw = response(), review = decodeVisionReview(raw, input)
  assert.deepEqual(searchReviewIssues(searchReviewEvidenceSchema.parse(review.searchEvidence), review.ruleResults), ['search-evidence-conflict:near-vehicle'])
  const audit = raw.searchEvidence.ruleAudits[0]; assert.ok(audit)
  const criterion = audit.criteria[0]; assert.ok(criterion)
  criterion.status = 'satisfied'
  audit.consistency = 'contradictory'
  assert.deepEqual(searchReviewIssues(searchReviewEvidenceSchema.parse(raw.searchEvidence), raw.ruleResults), ['search-evidence-conflict:near-vehicle'])
  audit.consistency = 'consistent'
  const concern = searchReviewEvidenceSchema.parse({ ...raw.searchEvidence, imageConcerns: ['Tiled overlay obscures highlights.'] })
  assert.deepEqual(searchReviewIssues(concern, raw.ruleResults), ['search-image-concern'])
})

test('search responses require all four comparisons and candidate-grounded evidence for every rule', () => {
  for (const mutate of [
    (raw: ReturnType<typeof response>) => { raw.searchEvidence.referenceComparisons.pop() },
    (raw: ReturnType<typeof response>) => { const comparison = raw.searchEvidence.referenceComparisons[3]; assert.ok(comparison); comparison.imageVersionId = 'a' },
    (raw: ReturnType<typeof response>) => { const result = raw.ruleResults[0]; assert.ok(result); result.evidenceImageVersionIds = ['a'] },
    (raw: ReturnType<typeof response>) => { raw.searchEvidence.ruleAudits = [] },
  ]) {
    const raw = response(); mutate(raw)
    assert.throws(() => decodeVisionReview(raw, input), error => error instanceof Error && error.message.includes('invalid or incomplete'))
  }
  const { searchEvidence: _evidence, ...legacy } = response()
  assert.throws(() => decodeVisionReview(legacy, input))
})

test('classified observations do not veto supported rules while overlays and unreadable active criteria remain blocking', () => {
  const raw = response(), rule = raw.ruleResults[0]
  assert.ok(rule)
  rule.status = 'violated'
  const current: VisionInput = { ...input, searchReview: { phase: 'initial', evidenceVersion: 2 } }
  for (const [concern, expected] of [
    [{ kind: 'observation', observation: 'Reference-like fog softens distant detail; capture time is unknown.' }, []],
    [{ kind: 'overlay', observation: 'A repeated watermark covers the image.' }, ['search-image-concern']],
  ] as const) {
    const searchEvidence = classifiedSearchReviewEvidenceSchema.parse({ ...raw.searchEvidence, imageConcerns: [concern] })
    const review = decodeVisionReview({ ...raw, searchEvidence }, current)
    assert.deepEqual(searchReviewIssues(searchEvidence, review.ruleResults), expected)
  }
  const unknown = classifiedSearchReviewEvidenceSchema.parse({ ...raw.searchEvidence,
    ruleAudits: [{ ruleId: 'near-vehicle', criteria: [{ criterion: 'near-field vehicle', status: 'unknown', observation: 'The subject pixels cannot be resolved.' }], consistency: 'unknown', reason: 'The active criterion is unreadable.' }],
    imageConcerns: [{ kind: 'unreadable-criterion', ruleId: 'near-vehicle', observation: 'The active vehicle criterion cannot be inspected.' }],
  })
  const review = decodeVisionReview({ ...raw, ruleResults: [{ ...rule, status: 'unknown' }], searchEvidence: unknown }, current)
  assert.deepEqual(searchReviewIssues(unknown, review.ruleResults), ['search-evidence-conflict:near-vehicle', 'search-image-concern'])
  assert.throws(() => decodeVisionReview({ ...raw, searchEvidence: { ...unknown, ruleAudits: raw.searchEvidence.ruleAudits } }, current))
  assert.throws(() => decodeVisionReview({ ...raw, searchEvidence: { ...unknown, imageConcerns: [{ kind: 'unreadable-criterion', ruleId: 'unrequested-detail', observation: 'Unknown face microtexture.' }] } }, current))
  const historical = { ...raw, searchEvidence: { ...raw.searchEvidence, imageConcerns: ['Unknown capture time.'] } }
  assert.deepEqual(searchReviewIssues(searchReviewEvidenceSchema.parse(decodeVisionReview(historical, input).searchEvidence), raw.ruleResults), ['search-image-concern'])
  assert.throws(() => decodeVisionReview(historical, current))
})

test('an inapplicable conditional clause does not invalidate supported applicable evidence or establish an entirely inapplicable rule', () => {
  const evidence = searchReviewEvidenceSchema.parse({ referenceComparisons: [], imageConcerns: [], ruleAudits: [{ ruleId: 'daylight', consistency: 'consistent', reason: 'The scene is outdoors; face lighting applies only when a face is visible.', criteria: [{ criterion: 'natural daylight', status: 'satisfied', observation: 'Diffuse outdoor daylight.' }, { criterion: 'face lighting when present', status: 'not-applicable', observation: 'No face is visible.' }] }] })
  const results = [{ ruleId: 'daylight', status: 'satisfied' }]
  assert.deepEqual(searchReviewIssues(evidence, results), [])
  const entirelyInapplicable = { ...evidence, ruleAudits: evidence.ruleAudits.map(audit => ({ ...audit, criteria: audit.criteria.filter(criterion => criterion.status === 'not-applicable') })) }
  assert.deepEqual(searchReviewIssues(entirelyInapplicable, results), ['search-evidence-conflict:daylight'])
})

test('v4 live and replayed search reviews require focal category evidence with or without a crop plan', () => {
  const referenceSubjectMatch = {
    referenceCoreSubject: 'vehicle',
    candidateCoreSubject: 'vehicle',
    status: 'matched',
    reason: 'A vehicle is the focal point in the candidate and positive references.',
  }
  const ruleId = 'portrait-framing'
  const reviewInput: VisionInput = { ...input, rules: [{ ruleId, statement: 'Frame the vehicle in portrait orientation.', dimension: 'composition', stage: 'final', strength: 'preferred' }] }
  const raw = response()
  const legacyEvidence = {
    ...raw.searchEvidence,
    ruleAudits: [{ ruleId, criteria: [{ criterion: 'portrait framing', status: 'violated', observation: 'The candidate is landscape.' }], consistency: 'consistent', reason: 'Landscape framing does not satisfy the requested portrait orientation.' }],
  }
  const cropPlan = {
    cropRect: { x: 0.3, y: 0, width: 0.4, height: 1 },
    protectedRegion: { x: 0.4, y: 0.5, width: 0.2, height: 0.3 },
    repairableRuleIds: [ruleId],
    reason: 'A portrait crop retains the whole vehicle below the clock.',
  }
  for (const cropOutput of [false, true]) {
    const request = { ...reviewInput, ...(cropOutput ? {
      candidatePotential: 'crop-potential-v1' as const,
      cropReadiness: { version: 'lockscreen-crop-v2' as const, safeTopRatio: 0.31, targetAspectRatio: 0.56, directBonus: 0.08 },
    } : {}) }
    const legacy = {
      ...raw,
      ruleResults: [{ ruleId, status: 'violated', source: 'inferred', reason: 'The candidate is landscape.', evidenceImageVersionIds: ['candidate'] }],
      cropPotential: 'crop-candidate',
      searchEvidence: legacyEvidence,
      ...(cropOutput ? { cropPlan } : {}),
    }
    const current = { ...legacy, searchEvidence: { ...legacy.searchEvidence, referenceSubjectMatch } }
    const v4Input: VisionInput = { ...request, searchReview: { phase: 'initial', evidenceVersion: 4, referenceSubjectPolicy: 'match-reference' } }
    const v3Input: VisionInput = { ...request, searchReview: { phase: 'initial', evidenceVersion: 3 } }

    assert.deepEqual(decodeVisionReview(current, v4Input), current)
    const savedCurrent = visionReviewSchema.parse(current)
    assert.deepEqual(savedCurrent, current)
    assert.deepEqual(decodeVisionReview(savedCurrent, v4Input), current)
    assert.throws(() => decodeVisionReview(legacy, v4Input), { code: 'vision-invalid-output' })
    const savedLegacy = visionReviewSchema.parse(legacy)
    assert.throws(() => decodeVisionReview(savedLegacy, v4Input), { code: 'vision-invalid-output' })
    assert.deepEqual(decodeVisionReview(legacy, v3Input), legacy)
    assert.deepEqual(decodeVisionReview(savedLegacy, v3Input), legacy)
  }
})

test('thumbnail subject rejection requires evidence from the candidate and an allowed positive reference', () => {
  const policy = { sharedRequiredRuleIds: [], alternativeGroups: [], referenceSubjectIds: ['positive-reference'] }
  const referenceSubjectMismatch = {
    referenceImageVersionId: 'positive-reference',
    evidenceImageVersionId: 'candidate',
    referenceCoreSubject: 'otter',
    candidateCoreSubject: 'human swimmer',
    observation: 'The candidate shows a human swimmer in the center of the frame.',
  }
  const candidate = {
    imageVersionId: 'candidate', decision: 'obvious-reject', reason: 'The focal category is different.', requiredViolations: [],
  }
  for (const [mismatch, expectedDecision] of [
    [referenceSubjectMismatch, 'obvious-reject'],
    [null, 'deep-review'],
    [{ ...referenceSubjectMismatch, referenceImageVersionId: 'negative-reference' }, 'deep-review'],
    [{ ...referenceSubjectMismatch, evidenceImageVersionId: 'another-candidate' }, 'deep-review'],
  ] as const) {
    const raw = { items: [{ ...candidate, referenceSubjectMismatch: mismatch }] }
    assert.equal(decodeVisionScreening(raw, ['candidate'], policy).items[0]?.decision, expectedDecision)
  }
})

test('bounded complete reference views fit the pixel budget without omitting references or changing originals', async () => {
  const f = await serviceFixture(undefined, { maxImportBytes: 4_000_000, previewMaxDimension: 128 })
  await f.service.initialize()
  try {
    const style = z.object({ id: z.string() }).parse(await f.action('style-create', { operationId: 'style', name: 'Four references' }))
    const uploads = []
    for (let seed = 1; seed <= 4; seed++) {
      const pixels = Buffer.alloc(512 * 512 * 3)
      let value = seed
      for (let index = 0; index < pixels.length; index++) { value = Math.imul(value, 1664525) + 1013904223 | 0; pixels[index] = value >>> 24 }
      const bytes = await sharp(pixels, { raw: { width: 512, height: 512, channels: 3 } }).png().toBuffer()
      uploads.push({ name: `reference-${seed}.png`, mime: 'image/png', base64: bytes.toString('base64'), role: 'positive', intent: 'overall', dimensions: [] })
    }
    await f.action('reference-import', { operationId: 'references', styleId: style.id, expectedRevision: 1, files: uploads })
    const candidate = z.object({ id: z.string() }).parse(await f.action('candidate-create', { operationId: 'candidate', styleId: style.id, expectedRevision: 2 }))
    const saved = f.domain.require('candidate', candidate.id)
    const standard = { ...saved, recipe: { ...saved.recipe, referenceStrategy: { maxImages: 4, maxBytes: 500_000 } } }
    const originals = await Promise.all(standard.references.map(async snapshot => {
      const image = f.domain.authorizedImage(snapshot.reference.imageVersionId, f.actor).image
      return { image, bytes: await f.files.read(image.blob) }
    }))
    assert.equal(originals.length, 4)
    assert.ok(originals.reduce((sum, item) => sum + item.bytes.length, 0) > standard.recipe.referenceStrategy.maxBytes)
    const views = await referenceImages(f.domain, f.files, standard, f.actor, new AbortController().signal, true)
    assert.equal(views.length, 4)
    assert.deepEqual(new Set(views.map(view => view.imageVersionId)), new Set(originals.map(item => item.image.id)))
    assert.ok(views.reduce((sum, view) => sum + (view.bytes?.length ?? 0), 0) <= 500_000)
    for (const view of views) {
      assert.ok(view.bytes)
      const geometry = await sharp(view.bytes).metadata()
      assert.equal(geometry.width, 128); assert.equal(geometry.height, 128)
      assert.equal(JSON.parse(view.role).representation, 'full-frame-preview')
    }
    for (const { image, bytes } of originals) {
      assert.equal(createHash('sha256').update(await f.files.read(image.blob)).digest('hex'), image.blob.digest)
      assert.deepEqual(await f.files.read(image.blob), bytes)
    }
    await assert.rejects(referenceImages(f.domain, f.files, { ...standard, recipe: { ...standard.recipe, referenceStrategy: { maxImages: 3, maxBytes: 500_000 } } }, f.actor, new AbortController().signal, true), /no reference was silently omitted/)
    await assert.rejects(referenceImages(f.domain, f.files, { ...standard, recipe: { ...standard.recipe, referenceStrategy: { maxImages: 4, maxBytes: 1 } } }, f.actor, new AbortController().signal, true), /no reference was silently omitted/)
  } finally { await f.cleanup() }
})

test('aesthetic evidence v3 blocks quality-blocker concerns while keeping ordinary observations non-blocking', () => {
  const raw = response(), rule = raw.ruleResults[0]
  assert.ok(rule)
  rule.status = 'satisfied'
  raw.searchEvidence.ruleAudits[0]!.criteria = [{ criterion: 'near-field vehicle', status: 'satisfied', observation: 'Clear vehicle visible.' }]
  const v3Input: VisionInput = { ...input, searchReview: { phase: 'initial', evidenceVersion: 3 } }
  const blockerEvidence = aestheticSearchReviewEvidenceSchema.parse({ ...raw.searchEvidence, imageConcerns: [{ kind: 'quality-blocker', observation: 'Severe grayscale snapshot against color reference.' }] })
  const reviewedBlocker = decodeVisionReview({ ...raw, searchEvidence: blockerEvidence }, v3Input)
  assert.deepEqual(searchReviewIssues(blockerEvidence, reviewedBlocker.ruleResults), ['search-image-concern'])
  const noteEvidence = aestheticSearchReviewEvidenceSchema.parse({ ...raw.searchEvidence, imageConcerns: [{ kind: 'observation', observation: 'Reference-like film grain.' }] })
  const reviewedNote = decodeVisionReview({ ...raw, searchEvidence: noteEvidence }, v3Input)
  assert.deepEqual(searchReviewIssues(noteEvidence, reviewedNote.ruleResults), [])

  const violatedUnknownConsistency = aestheticSearchReviewEvidenceSchema.parse({
    ...raw.searchEvidence,
    ruleAudits: [{
      ruleId: 'near-vehicle',
      criteria: [{ criterion: 'near-field vehicle', status: 'violated', observation: 'No vehicle present.' }],
      consistency: 'unknown',
      reason: 'Missing main object while another detail is unclear.',
    }],
    imageConcerns: [{ kind: 'observation', observation: 'Minor note.' }],
  })
  const violatedResults = [{ ruleId: 'near-vehicle', status: 'violated' }]
  assert.deepEqual(searchReviewIssues(violatedUnknownConsistency, violatedResults), ['search-evidence-conflict:near-vehicle'])
  assert.deepEqual(searchReviewIssues(violatedUnknownConsistency, violatedResults, { evidenceVersion: 3 }), [])

  const contradictoryViolated = { ...violatedUnknownConsistency, ruleAudits: [{ ...violatedUnknownConsistency.ruleAudits[0]!, consistency: 'contradictory' as const }] }
  assert.deepEqual(searchReviewIssues(contradictoryViolated, violatedResults, { evidenceVersion: 3 }), ['search-evidence-conflict:near-vehicle'])
})
