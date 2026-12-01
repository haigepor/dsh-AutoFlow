/** Frozen search quality policy, ranking and independent-review reconciliation. */
import { z } from 'zod'
import { assessmentSchema, dimensionSchema, jsonSchema, type Assessment, type StyleStandard } from '../shared/model.ts'
import { contentDigest } from '../domain/repository.ts'
import { searchCropReadinessPolicySchema } from '../shared/search-crop-readiness.ts'
type Recipe = StyleStandard['recipe']

/** New searches freeze these limits; existing searches keep their admitted selection policy. */
const searchQualityFields = z.strictObject({
  candidateMultiplier: z.number().int().min(1).max(5),
  boundaryScore: z.number().min(0).max(1), maxBoundaryReviews: z.number().int().positive(),
  minSimilarity: z.number().min(0).max(1).optional(),
  minCoreDimensionScore: z.number().min(0).max(1).optional(),
  rejectInfeasibleCrop: z.boolean().optional(),
})
/** Versions 1–4 retain their exact fields; v5 requires an explicit linked lock-screen policy. */
export const searchQualityPolicySchema = z.union([
  searchQualityFields.extend({ version: z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4)]) }),
  searchQualityFields.extend({ version: z.literal(5), cropReadiness: searchCropReadinessPolicySchema }),
])
export type SearchQualityPolicy = z.infer<typeof searchQualityPolicySchema>

/** @param assessment Saved candidate evidence. @param recipe Frozen preference scale. @returns Weighted similarity normalized to zero through one, independent of binary rule coverage. */
export function searchSimilarity(assessment: Assessment, recipe: Recipe): number {
  let score = 0, total = 0
  for (const dimension of dimensionSchema.options) {
    const weight = recipe.preferenceScale.weights[dimension]
    if (weight === undefined || weight === 0) continue
    const value = assessment.preferenceScores[dimension]
    if (value === undefined) return 0
    score += weight * (value - recipe.preferenceScale.min) / (recipe.preferenceScale.max - recipe.preferenceScale.min)
    total += weight
  }
  return total === 0 ? 0 : score / total
}

/** @param assessment Completed candidate assessment. @param recipe Frozen preference scale. @param quality Optional quality gate policy. @returns Whether the candidate meets all frozen verdict, crop-potential, similarity and core-dimension floors. */
export function searchCandidateEligible(assessment: Assessment, recipe: Recipe, quality?: SearchQualityPolicy): boolean {
  if (assessment.technicalStatus !== 'completed' || assessment.verdict !== 'pass') return false
  if (!quality || quality.version < 4) return true
  if (quality.rejectInfeasibleCrop && assessment.cropPotential === 'infeasible') return false
  if (quality.minSimilarity !== undefined && searchSimilarity(assessment, recipe) < quality.minSimilarity) return false
  if (quality.minCoreDimensionScore !== undefined) {
    for (const dimension of ['color', 'lighting'] as const) {
      if ((recipe.preferenceScale.weights[dimension] ?? 0) <= 0) continue
      const score = assessment.preferenceScores[dimension]
      if (score === undefined || score < quality.minCoreDimensionScore) return false
    }
    if (quality.rejectInfeasibleCrop && (recipe.preferenceScale.weights.composition ?? 0) > 0) {
      const composition = assessment.preferenceScores.composition
      if (composition === undefined || composition < Math.min(0.3, quality.minCoreDimensionScore)) return false
    }
  }
  return true
}

/** @param assessments Completed candidates. @param recipe Frozen preference scale. @param quality Optional versioned quality gate. @returns Qualified candidates ordered by similarity with the frozen policy’s direct-crop bonus and stable image identity. */
export function rankSearchCandidates(assessments: readonly Assessment[], recipe: Recipe, quality?: SearchQualityPolicy): Assessment[] {
  const bonus = quality?.version === 5 ? quality.cropReadiness.directBonus : quality?.version === 4 ? 0.03 : 0
  const rankScore = (item: Assessment) => searchSimilarity(item, recipe) + (item.cropPotential === 'direct' ? bonus : 0)
  return assessments.filter(item => searchCandidateEligible(item, recipe, quality))
    .sort((a, b) => rankScore(b) - rankScore(a) || a.imageVersionId.localeCompare(b.imageVersionId, 'en'))
}

/** @param assessment A threshold-qualified candidate. @param recipe Frozen preference scale. @param threshold Frozen boundary score. @returns Whether contradictory preferences or weak similarity require independent pixels review. */
export function searchNeedsIndependentReview(assessment: Assessment, recipe: Recipe, threshold: number): boolean {
  return assessment.ruleResults.some(result => result.result === 'violated') || searchSimilarity(assessment, recipe) < threshold
}

/** @param first Original evidence. @param second Independent evidence challenge, absent when its quota is exhausted. @param recipe Frozen preference scale. @param requiredRuleIds Optional required rule identities whose disagreement blocks mutual pass. @param quality Optional versioned quality gate; v4 reconciles numeric dimension scores symmetrically instead of taking per-dimension minimums. @returns One final assessment preserving both request identities; disagreements remain reviewable. */
export function reconcileSearchReviews(first: Assessment, second: Assessment | undefined, recipe: Recipe, requiredRuleIds?: ReadonlySet<string>, quality?: Pick<SearchQualityPolicy, 'version'>): Assessment {
  const disagreements = second === undefined ? [] : first.ruleResults.filter(left => second.ruleResults.some(right => right.ruleId === left.ruleId && left.result !== right.result)).map(result => result.ruleId)
  const blockingDisagreements = requiredRuleIds ? disagreements.filter(ruleId => requiredRuleIds.has(ruleId)) : disagreements
  const evidence = second ?? first
  const verdict = second === undefined ? 'needs-review' : first.verdict === 'reject' || second.verdict === 'reject' ? 'reject' : first.verdict !== 'pass' || second.verdict !== 'pass' || blockingDisagreements.length ? 'needs-review' : 'pass'
  const combine = (left: number, right: number) => quality && quality.version >= 4 ? (left + right) / 2 : Math.min(left, right)
  const preferenceScores = Object.fromEntries(dimensionSchema.options.flatMap(dimension => {
    const left = first.preferenceScores[dimension], right = second?.preferenceScores[dimension]
    return left === undefined ? [] : [[dimension, right === undefined ? left : combine(left, right)]]
  }))
  const data = z.object({ reviewQueueReasons: z.array(z.string()) }).catchall(jsonSchema).parse(evidence.data)
  const weightSum = dimensionSchema.options.reduce((sum, dimension) => sum + (recipe.preferenceScale.weights[dimension] ?? 0), 0)
  const rawScore = dimensionSchema.options.reduce((sum, dimension) => sum + (recipe.preferenceScale.weights[dimension] ?? 0) * (preferenceScores[dimension] ?? 0), 0)
  const score = weightSum > 0 ? rawScore / weightSum : 0
  return assessmentSchema.parse({ ...evidence, id: `search-quality-${contentDigest({ first: first.id, second: second?.id ?? null }).slice(10, 50)}`, verdict, preferenceScores, data: { ...data, score,
    searchQuality: { firstReview: first.reviewBundleId, independentReview: second?.reviewBundleId ?? null, disagreements },
    reviewQueueReasons: [...data.reviewQueueReasons, ...(verdict === 'needs-review' ? [second === undefined ? 'search-independent-budget' : 'search-review-disagreement'] : [])],
  } })
}
