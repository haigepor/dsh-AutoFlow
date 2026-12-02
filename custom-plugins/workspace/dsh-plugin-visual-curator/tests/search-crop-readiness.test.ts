/** Lock-screen instructions are recorded only for explicitly linked request policies. */
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import test from 'node:test'
import sharp from 'sharp'
import { z } from 'zod'
import { CompatibleVisionProvider, type VisionInput } from '../src/media/vision.ts'
import { searchCropReadinessInstructions } from '../src/media/search-review-evidence.ts'
import { searchEvidencePolicy, searchQualityV6Schema } from '../src/host/search-quality.ts'
import { searchCropReadinessGeometrySchema, searchCropReadinessPolicySchema } from '../src/shared/search-crop-readiness.ts'

const provider = new CompatibleVisionProvider({ endpoint: 'https://vision.example.test/chat', model: 'fixture', supportsMultiImage: true, maxImages: 8, maxImageBytes: 100_000, maxRequestBytes: 500_000, maxOutputTokens: 2000, temperature: 0 }, { async request() { throw new Error('Describing frozen requests must not perform network I/O.') } })

async function visionInput(): Promise<VisionInput> {
  const bytes = await sharp({ create: { width: 16, height: 24, channels: 3, background: '#328833' } }).png().toBuffer()
  return { requestId: 'linked-search', taskBrief: 'Find matching urban photography.', stage: 'final', rules: [], images: [{ imageVersionId: 'candidate', role: 'screening-candidate', bytes, mime: 'image/png', digest: createHash('sha256').update(bytes).digest('hex') }], screeningPolicy: { sharedRequiredRuleIds: [], alternativeGroups: [], aestheticScreening: true } }
}

test('planning, screening and review record the same target geometry and core task subject without changing historical prompts', async () => {
  const cropReadiness = searchCropReadinessPolicySchema.parse({ version: 'lockscreen-crop-v1', safeTopRatio: 1032 / 3280, targetAspectRatio: 1845 / 3280, directBonus: 0.08, preserveReferenceSubject: true })
  const input = await visionInput()
  for (const operation of ['plan-search', 'screen', 'review'] as const) {
    const historical = provider.describeRequest(input, operation)
    const linked = provider.describeRequest({ ...input, cropReadiness }, operation)
    const payload = z.object({ input: z.object({ cropReadiness: searchCropReadinessPolicySchema.optional() }) })
    assert.equal(payload.parse(JSON.parse(historical.inputText)).input.cropReadiness, undefined)
    assert.deepEqual(payload.parse(JSON.parse(linked.inputText)).input.cropReadiness, cropReadiness)
    assert.equal(linked.promptVersion, historical.promptVersion)
    assert.ok(linked.instructions.startsWith(historical.instructions))
    assert.match(linked.instructions, /31\.46%/)
    assert.match(linked.instructions, /empty building/)
    assert.match(linked.instructions, /landscape orientation.*alone does not establish infeasibility/)
  }
  const review = searchCropReadinessInstructions(cropReadiness, 'review')
  assert.match(review, /crop alone.*without image generation/)
  assert.match(review, /light extension.*crop-candidate/)
  assert.match(review, /taskRelevance="irrelevant"/)
  assert.doesNotMatch(searchCropReadinessInstructions({ ...cropReadiness, preserveReferenceSubject: false }, 'review'), /taskRelevance="irrelevant"/)
})

test('v6 review requests apply lock-screen geometry independently of reference subject matching', async () => {
  const input = await visionInput()
  const geometry = searchCropReadinessGeometrySchema.parse({
    version: 'lockscreen-crop-v2', safeTopRatio: 1032 / 3280, targetAspectRatio: 1845 / 3280, directBonus: 0.08,
  })
  for (const [preserveReferenceSubject, expectedPolicy] of [
    [true, { evidenceVersion: 4, referenceSubjectPolicy: 'match-reference' }],
    [false, { evidenceVersion: 3, referenceSubjectPolicy: 'task-only' }],
  ] as const) {
    for (const cropReadiness of [undefined, geometry]) {
      const quality = searchQualityV6Schema.parse({
        version: 6, candidateMultiplier: 3, boundaryScore: 0.75, maxBoundaryReviews: 20,
        preserveReferenceSubject, visualSeedLimit: 4, relatedSeedMinSimilarity: 0.8, relatedPerSeedLimit: 3,
        ...(cropReadiness ? { cropReadiness } : {}),
      })
      const evidence = searchEvidencePolicy(quality)
      assert.deepEqual(evidence, expectedPolicy)
      const review = provider.describeRequest({
        ...input, searchReview: { phase: 'initial', ...evidence }, ...(cropReadiness ? { cropReadiness } : {}),
      }, 'review')
      assert.equal(/searchEvidence\.referenceSubjectMatch/.test(review.instructions), preserveReferenceSubject)
      assert.equal(/31\.46% is reserved for the lock-screen clock/.test(review.instructions), cropReadiness !== undefined)
    }
  }
})
