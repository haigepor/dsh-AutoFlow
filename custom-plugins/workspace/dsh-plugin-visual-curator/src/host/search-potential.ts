/** Crop feasibility proposals use existing review evidence and never create selections. */
import type { Assessment, ImageVersion, StyleStandard, StyleCandidate } from '../shared/model.ts'
import { readReferenceSubjectStatus } from '../media/search-review-evidence.ts'
import type { VisionReview } from '../media/vision.ts'
import { searchPotentialSchema, type SearchPotential } from '../shared/search-potential.ts'
import { matchStyle } from './style-execution.ts'
import { searchCandidateEligible, type SearchQualityPolicy } from './search-quality.ts'

/** @param assessment Saved assessment, absent before review. @returns Its validated crop proposal, absent for historical assessments. */
export function readSearchPotential(assessment: Assessment | undefined): SearchPotential | undefined {
  const data = assessment?.data
  if (!data || typeof data !== 'object' || Array.isArray(data) || !('searchPotential' in data)) return undefined
  return searchPotentialSchema.parse(data.searchPotential)
}

/** @param input Frozen style, validated review and candidate dimensions. @returns A proposal only when the stated crop can satisfy the same rules without changing subject or quality floors. */
export function searchPotentialForReview(input: { standard: StyleStandard | StyleCandidate; image: ImageVersion; assessment: Assessment & { verdict: 'pass' | 'reject' | 'needs-review' }; output: VisionReview; focusRuleIds: readonly string[]; focusResults: readonly { ruleId: string; result: string }[]; focusVerdict: string; evidenceIssues: readonly string[]; quality?: SearchQualityPolicy }): SearchPotential | undefined {
  const { standard, image, assessment, output } = input, plan = output.cropPlan
  if ((input.quality?.version === 6 || input.quality?.version === 7 || input.quality?.version === 8) && input.quality.preserveReferenceSubject && readReferenceSubjectStatus(assessment.data) !== 'matched') return undefined
  if (!plan || assessment.verdict === 'pass' || standard.kind !== 'modelProfile' || !standard.recipe.styleMatching || output.taskRelevance !== 'relevant' || input.focusVerdict !== 'matched' || input.evidenceIssues.length || output.cropPotential === 'infeasible') return undefined
  if (!plan.repairableRuleIds.some(id => assessment.ruleResults.some(result => result.ruleId === id && result.result === 'violated'))) return undefined
  const predicted = assessment.ruleResults.map(result => plan.repairableRuleIds.includes(result.ruleId) ? { ...result, result: 'satisfied' as const } : result)
  if (matchStyle(standard, predicted, standard.recipe.styleMatching.minSatisfiedRatio, input.focusRuleIds, input.focusResults).verdict !== 'matched' || !searchCandidateEligible({ ...assessment, verdict: 'pass' }, standard.recipe, input.quality)) return undefined
  const expectedWidth = Math.floor(image.geometry.width * plan.cropRect.width), expectedHeight = Math.floor(image.geometry.height * plan.cropRect.height)
  if (expectedWidth < 1 || expectedHeight < 1) return undefined
  return { ...plan, version: 'crop-potential-v1', sourceVerdict: assessment.verdict, unresolvedRuleIds: assessment.ruleResults.filter(result => !['satisfied', 'not-applicable'].includes(result.result) && !plan.repairableRuleIds.includes(result.ruleId)).map(result => result.ruleId), expectedWidth, expectedHeight, dimensionsVerified: !image.blob.remoteSource }
}
