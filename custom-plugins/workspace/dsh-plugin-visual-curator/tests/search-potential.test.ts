/** Crop proposals retain raw failures and use the existing thresholds without admitting selections. */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { assessmentSchema, imageVersionSchema, modelProfileSchema, recipeSchema, ruleSchema } from '../src/shared/model.ts'
import { decodeVisionReview, type VisionInput, type VisionReview } from '../src/media/vision.ts'
import { readSearchPotential, searchPotentialForReview } from '../src/host/search-potential.ts'
import type { SearchQualityPolicy } from '../src/host/search-quality.ts'
import { resultCategory } from '../src/shared/search-feedback.ts'
import { searchCropPlanSchema } from '../src/shared/search-potential.ts'
import { wallpaperStartSchema } from '../src/shared/wallpaper.ts'

const base = { schemaVersion: 1, profileId: 'crop-potential', createdAt: '2026-11-30T00:00:00.000Z' }
const rules = (['subject', 'composition', 'depth'] as const).map(dimension => ruleSchema.parse({ ruleId: dimension, dimension, statement: { subject: 'A person clearly dominates; clothing and pose are preferences.', composition: 'A clean portrait composition.', depth: 'Natural shallow depth of field.' }[dimension], condition: {}, strength: 'preferred', stage: 'final', check: { kind: 'visual', criterion: 'Inspect actual pixels.' }, exceptions: [], supportRefs: [], counterRefs: [], confirmation: { status: 'suggested' } }))
const recipe = recipeSchema.parse({ ...base, id: 'recipe', kind: 'recipe', visionRevision: 'fixture', model: 'fixture', vendorVersion: null, promptVersion: 'visual-curator-rules-v3', outputSchemaVersion: '1', preprocessingVersion: '1', referenceStrategy: { maxImages: 4, maxBytes: 100000 }, preferenceScale: { min: 0, max: 1, weights: { subject: 1, composition: 1, depth: 1 } }, styleMatching: { version: 3, minSatisfiedRatio: 1 }, unknownPolicy: 'needs-review', tieBreak: 'stable-id' })
const standard = modelProfileSchema.parse({ ...base, id: 'profile', kind: 'modelProfile', styleId: 'style', draftId: 'draft', draftRevision: 1, access: { kind: 'profile-library' }, analysisRunId: 'analysis', referenceDigest: `sha256-v1:${'a'.repeat(64)}`, contentDigest: `sha256-v1:${'b'.repeat(64)}`, revision: 1, model: 'fixture', matchingPrompt: 'Use the frozen rules.', rules, references: [], recipe, groups: [], options: rules.map(rule => ({ rule, enabled: true, groupId: null, selectionSource: 'model', sourceStatement: rule.statement, reason: 'consistent' })) })
const image = imageVersionSchema.parse({ ...base, id: 'candidate', kind: 'imageVersion', assetId: 'asset', versionKind: 'normalized', blob: { digest: 'a'.repeat(64), byteLength: 1000, mime: 'image/png', storageRef: 'candidate.png' }, geometry: { width: 4000, height: 3000, colorSpace: 'srgb', processorVersion: 'fixture' } })
const plan = { cropRect: { x: 0.3, y: 0, width: 0.4, height: 1 }, protectedRegion: { x: 0.4, y: 0.3, width: 0.2, height: 0.5 }, repairableRuleIds: ['composition'], reason: 'A centered portrait crop retains the entire visible person and both hands.' }
const input: VisionInput = { requestId: 'review', taskBrief: 'Find a person in natural surroundings.', promptVersion: 'visual-curator-rules-v3', subjectReviewPolicy: 'dominance-v2', candidatePotential: 'crop-potential-v1', rules, stage: 'final', images: [{ imageVersionId: image.id, digest: image.blob.digest, mime: 'image/png', bytes: Buffer.alloc(1), role: 'subject' }] }
const output: VisionReview = { ruleResults: rules.map(rule => ({ ruleId: rule.ruleId, status: rule.dimension === 'composition' ? 'violated' : 'satisfied', source: 'inferred', reason: rule.dimension === 'composition' ? 'The current image is landscape.' : 'Supported by the actual candidate.', evidenceImageVersionIds: [image.id] })), cropPotential: 'crop-candidate', preferenceScores: rules.map(rule => ({ dimension: rule.dimension, score: 0.8 })), taskRelevance: 'relevant', subjectFocus: [{ ruleId: 'subject', requirement: 'dominant', observed: 'dominant', reason: 'The full person is the clear focal point.', evidenceImageVersionIds: [image.id] }], cropPlan: plan }
const assessment = assessmentSchema.parse({ ...base, id: 'assessment', kind: 'assessment', imageVersionId: image.id, runId: 'search', stage: 'final', standard: { kind: 'modelProfile', id: standard.id, contentDigest: standard.contentDigest }, recipeId: recipe.id, reviewBundleId: 'review', technicalStatus: 'completed', verdict: 'reject', ruleResults: output.ruleResults.map(rule => ({ ruleId: rule.ruleId, result: rule.status, basis: 'inferred', reason: rule.reason })), cropPotential: 'crop-candidate', preferenceScores: { subject: 0.8, composition: 0.8, depth: 0.8 }, data: {} })
const proposalInput = { standard, image, assessment: { ...assessment, verdict: 'reject' as const }, output: decodeVisionReview(output, input), focusRuleIds: ['subject'], focusResults: [{ ruleId: 'subject', result: 'satisfied' }], focusVerdict: 'matched', evidenceIssues: [], quality: { version: 4 as const, candidateMultiplier: 3, boundaryScore: 0.75, maxBoundaryReviews: 20, minSimilarity: 0.55, minCoreDimensionScore: 0.35 } }

test('a concrete crop is potential, never a qualified selection, and preserves raw rule failures', () => {
  const potential = searchPotentialForReview(proposalInput)
  assert.ok(potential)
  assert.deepEqual([potential.expectedWidth, potential.expectedHeight], [1600, 3000])
  assert.equal(potential.sourceVerdict, 'reject')
  assert.equal(potential.dimensionsVerified, true)
  assert.equal(assessment.ruleResults.find(rule => rule.ruleId === 'composition')?.result, 'violated')
  const saved = { ...assessment, verdict: 'needs-review' as const, data: { searchPotential: potential } }
  assert.deepEqual(readSearchPotential(saved), potential)
  assert.equal(resultCategory({ selected: false, technicalFailed: false, potential: true, verdict: saved.verdict }), 'potential')
  assert.equal(resultCategory({ selected: true, technicalFailed: false, potential: true, verdict: 'pass' }), 'selected')
  assert.equal(readSearchPotential(assessment), undefined)
  assert.equal(searchPotentialForReview({ ...proposalInput, assessment: { ...assessment, verdict: 'pass' } }), undefined)
})

test('the model cannot crop away hands or claim crop repairs for pose, clothes, depth, required or unrelated rules', () => {
  const invalid = [
    { ...plan, protectedRegion: { x: 0.1, y: 0.3, width: 0.8, height: 0.5 } },
    { ...plan, repairableRuleIds: ['subject'] },
    { ...plan, repairableRuleIds: ['depth'] },
    { ...plan, repairableRuleIds: ['other'] },
    { ...plan, repairableRuleIds: ['composition', 'composition'] },
  ]
  for (const cropPlan of invalid) assert.throws(() => decodeVisionReview({ ...output, cropPlan }, input), { code: 'vision-invalid-output' })
  assert.throws(() => decodeVisionReview(output, { ...input, rules: rules.map(rule => rule.ruleId === 'composition' ? { ...rule, strength: 'required' } : rule) }), { code: 'vision-invalid-output' })
  assert.equal(searchCropPlanSchema.safeParse({ ...plan, cropRect: { x: 0.9, y: 0, width: 0.4, height: 1 } }).success, false)
})

test('potential does not bypass subject, task, evidence, unrepairable differences or numeric quality floors', () => {
  for (const focusVerdict of ['not-matched', 'unknown']) assert.equal(searchPotentialForReview({ ...proposalInput, focusVerdict }), undefined)
  for (const taskRelevance of ['irrelevant', 'unknown'] as const) assert.equal(searchPotentialForReview({ ...proposalInput, output: { ...output, taskRelevance } }), undefined)
  assert.equal(searchPotentialForReview({ ...proposalInput, evidenceIssues: ['search-evidence-missing'] }), undefined)
  assert.equal(searchPotentialForReview({ ...proposalInput, output: { ...output, cropPotential: 'infeasible' } }), undefined)
  assert.equal(searchPotentialForReview({ ...proposalInput, assessment: { ...proposalInput.assessment, preferenceScores: { subject: 0.3, composition: 0.3, depth: 0.3 } } }), undefined)
  const depthFailure = { ...proposalInput.assessment, ruleResults: assessment.ruleResults.map(rule => rule.ruleId === 'depth' ? { ...rule, result: 'violated' as const } : rule) }
  assert.equal(searchPotentialForReview({ ...proposalInput, assessment: depthFailure }), undefined)
  const required = { ...standard, rules: standard.rules.map(rule => rule.ruleId === 'depth' ? { ...rule, strength: 'required' as const } : rule) }
  assert.equal(searchPotentialForReview({ ...proposalInput, standard: required, assessment: depthFailure }), undefined)
})

for (const version of [6, 8] as const) test(`v${version} subject-preserving search proposes crops only for a recorded focal category match`, () => {
  const baseQuality = {
    candidateMultiplier: proposalInput.quality.candidateMultiplier,
    boundaryScore: proposalInput.quality.boundaryScore,
    maxBoundaryReviews: proposalInput.quality.maxBoundaryReviews,
    minSimilarity: proposalInput.quality.minSimilarity,
    minCoreDimensionScore: proposalInput.quality.minCoreDimensionScore,
    visualSeedLimit: 4,
    relatedSeedMinSimilarity: 0.8,
    relatedPerSeedLimit: 3,
  }
  const buildQuality = (preserveReferenceSubject: boolean): SearchQualityPolicy => version === 8
    ? { ...baseQuality, version: 8, contactSheetProtocol: 'style-gate-v2', contactSheetMaxCandidates: 24, scopedUnreadableCriteria: true, preserveReferenceSubject }
    : { ...baseQuality, version: 6, preserveReferenceSubject }
  const quality = buildQuality(true)
  const subjectMatch = {
    referenceCoreSubject: 'person',
    candidateCoreSubject: 'person',
    status: 'matched',
    reason: 'A person is the focal point of the candidate and positive reference.',
  }
  const withSubjectMatch = (referenceSubjectMatch: typeof subjectMatch) => ({
    ...proposalInput.assessment,
    data: { searchEvidence: { referenceSubjectMatch } },
  })
  const matched = searchPotentialForReview({ ...proposalInput, quality, assessment: withSubjectMatch(subjectMatch) })
  assert.deepEqual(matched?.cropRect, plan.cropRect)
  assert.equal(searchPotentialForReview({ ...proposalInput, quality, assessment: withSubjectMatch({
    referenceCoreSubject: 'person', candidateCoreSubject: 'empty courtyard', status: 'mismatched', reason: 'No person is visible.',
  }) }), undefined)
  assert.equal(searchPotentialForReview({ ...proposalInput, quality, assessment: withSubjectMatch({
    referenceCoreSubject: 'person', candidateCoreSubject: 'obscured figure', status: 'unknown', reason: 'The figure is too small to identify.',
  }) }), undefined)
  assert.equal(searchPotentialForReview({ ...proposalInput, quality }), undefined)
  assert.deepEqual(searchPotentialForReview({ ...proposalInput, quality: buildQuality(false) })?.cropRect, plan.cropRect)
})

test('legacy responses and whole-batch wallpaper admissions retain their original fields', () => {
  const { cropPlan, ...legacy } = output
  const { candidatePotential, subjectReviewPolicy, ...legacyInput } = input
  assert.deepEqual(decodeVisionReview(legacy, legacyInput), legacy)
  assert.throws(() => decodeVisionReview(legacy, input), { code: 'vision-invalid-output' })
  assert.deepEqual(wallpaperStartSchema.parse({ operationId: 'crop', sourceRunId: 'search' }), { operationId: 'crop', sourceRunId: 'search' })
  assert.equal(wallpaperStartSchema.safeParse({ operationId: 'crop', sourceRunId: 'search', imageVersionIds: [] }).success, false)
  assert.equal(wallpaperStartSchema.safeParse({ operationId: 'crop', sourceRunId: 'search', imageVersionIds: ['a', 'a'] }).success, false)
})
