/** Versioned subject evidence is checked separately from weighted aesthetic preferences. */
import type { Rule, StyleCandidate, StyleStandard } from '../shared/model.ts'
import type { VisionReview } from '../media/vision.ts'

type Results = readonly { ruleId: string; result: string }[]

/** @param ruleIds Explicit focal-subject requirements. @param results Their current pixel judgments. @returns Coverage without averaging a weak subject against other dimensions. */
export function focusRuleVerdict(ruleIds: readonly string[], results: Results): 'matched' | 'not-matched' | 'unknown' {
  const states = ruleIds.map(id => results.find(result => result.ruleId === id)?.result)
  return states.includes('violated') ? 'not-matched' : states.some(state => state !== 'satisfied') ? 'unknown' : 'matched'
}

/** @param rules Exact reviewed rules. @param output Validated v3 response. @param policy New tasks separate subject dominance from clothing, pose and other preferences. @returns Rule judgments and independently scoped focal evidence; legacy tasks retain whole-rule focal checks. */
export function subjectReviewResults(rules: readonly Rule[], output: VisionReview, policy?: 'dominance-v2'): { ruleResults: VisionReview['ruleResults']; focusRuleIds: string[]; focusResults: { ruleId: string; result: string }[] } {
  const focus = (output.subjectFocus ?? []).filter(item => rules.some(rule => rule.ruleId === item.ruleId && rule.strength !== 'reference-only'))
  const ruleResults = output.ruleResults.map(result => {
    const evidence = focus.find(item => item.ruleId === result.ruleId)
    if (!evidence || evidence.requirement === 'presence-or-exclusion') return result
    const status = evidence.requirement === 'unknown' || evidence.observed === 'unknown' ? 'unknown' : evidence.observed === 'dominant' ? result.status : 'violated'
    return status === result.status ? result : { ...result, status, reason: evidence.reason }
  })
  return {
    focusRuleIds: focus.filter(item => item.requirement !== 'presence-or-exclusion').map(item => item.ruleId),
    ruleResults,
    focusResults: policy ? focus.map(item => ({ ruleId: item.ruleId, result: item.requirement === 'unknown' || item.observed === 'unknown' ? 'unknown' : item.observed === 'dominant' ? 'satisfied' : 'violated' })) : ruleResults.map(item => ({ ruleId: item.ruleId, result: item.status })),
  }
}

/** @param standard Frozen shared rules and enabled alternatives. @param results Reviewed rules for this stage. @param focusRuleIds Explicit focal requirements in this request. @returns Shared focus acceptance and at least one possible alternative; unrelated groups do not veto each other. */
export function subjectFocusVerdict(standard: StyleStandard | StyleCandidate, results: Results, focusRuleIds: readonly string[]): 'matched' | 'not-matched' | 'unknown' {
  if (standard.kind !== 'modelProfile') return focusRuleVerdict(focusRuleIds, results)
  const memberships = new Map(standard.options.filter(option => option.enabled && standard.rules.some(rule => rule.ruleId === option.rule.ruleId)).map(option => [option.rule.ruleId, option.groupId]))
  const shared = focusRuleVerdict(focusRuleIds.filter(id => !memberships.get(id)), results)
  if (shared !== 'matched') return shared
  const groups = [...new Set([...memberships.values()].filter((id): id is string => id !== null))]
  const states = groups.map(group => focusRuleVerdict(focusRuleIds.filter(id => memberships.get(id) === group), results))
  return states.length === 0 || states.includes('matched') ? 'matched' : states.includes('unknown') ? 'unknown' : 'not-matched'
}
