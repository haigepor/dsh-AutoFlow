/** Search reviewers expose clause evidence separately from their proposed rule labels. */
import { z } from 'zod'
import type { SearchCropReadinessPolicy } from '../shared/search-crop-readiness.ts'

/** @param policy Frozen downstream lock-screen geometry and task subject intent. @param operation Current search stage. @returns Additional linked-task requirements without modifying the frozen style rules or historical prompts. */
export function searchCropReadinessInstructions(policy: SearchCropReadinessPolicy, operation: 'plan-search' | 'screen' | 'review'): string {
  const subject = policy.version === 'lockscreen-crop-v1' && policy.preserveReferenceSubject
    ? 'This task must retain the broad core foreground subject category shared by the relevant frozen reference group. A person or active human subject cannot be replaced by an empty building or landscape merely because color and architecture match. Preserve the core subject category, not incidental clothing, identity, exact action or props. Do not require objects from unrelated alternative reference groups. In review, an absent core task subject means taskRelevance="irrelevant"; unresolved core identity means "unknown". Keep ruleResults and subjectFocus tied to their declared rules; do not invent a subject rule. '
    : ''
  const geometry = `The downstream target aspect is ${policy.targetAspectRatio}; its top ${(policy.safeTopRatio * 100).toFixed(2)}% is reserved for the lock-screen clock, so protected core pixels must stay below that line. Intentional cuts through a protected core retain their original frame contacts. Only classify cropPotential="infeasible" for a clear geometric conflict: a core cut through the top with no permitted way to keep its frame contact below the clock, or a rigid core spanning both left/right frame edges whose locked scale keeps it in the clock area. A landscape orientation, tight framing or lack of sky alone does not establish infeasibility; expandable background may make adaptation possible. Keep ambiguous geometry for deep review rather than inventing certainty. `
  if (policy.version === 'lockscreen-crop-v2') {
    if (operation === 'plan-search') return geometry + 'Prefer vertical sources with the focal point in the middle or lower frame and continuous empty background above it.'
    if (operation === 'screen') return ''
    return geometry + 'Use cropPotential="direct" only when cropping alone can preserve required pixels and clock clearance. Use "crop-candidate" when background extension is needed.'
  }
  if (operation === 'plan-search') return subject + geometry + 'Keep the core subject in every retrieval direction. Prefer vertical sources with the complete core in the middle/lower frame, natural continuous empty background above it and no rigid frame-contact conflict. Keep lighting and texture in pixel review rather than long search queries.'
  if (operation === 'screen') return subject + geometry + 'Use obvious-reject only for an unmistakably missing required task subject or a clearly impossible frame-contact configuration visible in the thumbnail. Retain uncertain or merely extension-dependent candidates for deep review; never target a rejection percentage.'
  return subject + geometry + 'Use cropPotential="direct" only when a target-ratio crop alone can preserve the core and clock clearance without image generation. Background extension, including light extension, remains "crop-candidate"; reserve "infeasible" for confirmed conflicts. Rank clean middle/lower subjects and naturally empty upper backgrounds ahead of extension-heavy alternatives only after the same style requirements pass. Explain the core subject and crop constraints in concise searchEvidence observations.'
}

const text = z.string().trim().min(1).max(4096)
const id = z.string().min(1).max(1024)
const status = z.enum(['satisfied', 'violated', 'unknown', 'not-applicable'])

/** Complete reference comparisons and rule audits accompany each new search review. */
export const searchReviewEvidenceSchema = z.strictObject({
  referenceComparisons: z.array(z.strictObject({ imageVersionId: id, observation: text })),
  ruleAudits: z.array(z.strictObject({ ruleId: id,
    criteria: z.array(z.strictObject({ criterion: text, status, observation: text })).min(1),
    consistency: z.enum(['consistent', 'contradictory', 'unknown']), reason: text,
  })),
  imageConcerns: z.array(text),
})

/** New reviews distinguish inspection blockers from ordinary visual observations. */
export const classifiedSearchReviewEvidenceSchema = searchReviewEvidenceSchema.extend({
  imageConcerns: z.array(z.discriminatedUnion('kind', [
    z.strictObject({ kind: z.literal('overlay'), observation: text }),
    z.strictObject({ kind: z.literal('unreadable-criterion'), ruleId: id, observation: text }),
    z.strictObject({ kind: z.literal('observation'), observation: text }),
  ])),
})

/** Aesthetic-gated search reviews also allow flagging photographic and wallpaper quality blockers. */
export const aestheticSearchReviewEvidenceSchema = searchReviewEvidenceSchema.extend({
  imageConcerns: z.array(z.discriminatedUnion('kind', [
    z.strictObject({ kind: z.literal('overlay'), observation: text }),
    z.strictObject({ kind: z.literal('unreadable-criterion'), ruleId: id, observation: text }),
    z.strictObject({ kind: z.literal('quality-blocker'), observation: text }),
    z.strictObject({ kind: z.literal('observation'), observation: text }),
  ])),
})

/** Pixel evidence identifying the focal category on both sides of a comparison. */
export const referenceSubjectMatchSchema = z.strictObject({
  referenceCoreSubject: z.string().trim().min(1).max(240),
  candidateCoreSubject: z.string().trim().min(1).max(240),
  status: z.enum(['matched', 'mismatched', 'unknown']),
  reason: z.string().trim().min(1).max(600),
})

/** Subject-preserving reviews require evidence separate from declared style rules. */
export const subjectSearchReviewEvidenceSchema = aestheticSearchReviewEvidenceSchema.extend({ referenceSubjectMatch: referenceSubjectMatchSchema })

/** Saved evidence retains the concern semantics frozen by its review request. */
export const storedSearchReviewEvidenceSchema = z.union([searchReviewEvidenceSchema, aestheticSearchReviewEvidenceSchema, classifiedSearchReviewEvidenceSchema, subjectSearchReviewEvidenceSchema])

const assessmentSubjectEvidence = z.object({ searchEvidence: z.object({ referenceSubjectMatch: referenceSubjectMatchSchema }) })

/** @param data Saved assessment data. @returns Structured reference-subject status when present and valid. */
export function readReferenceSubjectStatus(data: unknown): z.infer<typeof referenceSubjectMatchSchema>['status'] | undefined {
  const result = assessmentSubjectEvidence.safeParse(data)
  return result.success ? result.data.searchEvidence.referenceSubjectMatch.status : undefined
}

/** Candidate-grounded evidence, retained with the model response and final assessment. */
export type SearchReviewEvidence = z.infer<typeof storedSearchReviewEvidenceSchema>

/** Instructions govern evidence reliability without adding style requirements or a score floor. */
const searchReviewEvidenceCore = 'For this search review, inspect the first image as the candidate and every other supplied image as a frozen reference. Return one referenceComparisons entry per reference, using its exact imageVersionId and a concrete visual comparison; do not omit references or treat reference objects as mandatory candidate content. Return one ruleAudits entry per requested rule. Break each compound rule into all of its stated criteria; record a concise pixel observation and status for every criterion before proposing the rule label. Apply only the stated condition and exceptions. Missing a named near-field vehicle cannot be replaced by clear water, stones or another object. Low saturation does not establish high brightness, low contrast or shallow depth. A future crop is not evidence that the current frame satisfies an aspect or composition requirement. Use actual source geometry and reference framing for aspect and proximity; do not invent a numeric tolerance or subject-size threshold. Report unknown when the supplied evidence cannot support a conclusion. A satisfied rule requires every applicable criterion to be supported; a visible failed criterion requires violated, and unresolved applicable evidence requires unknown. Rules from a different alternative group may be not-applicable, with their criteria marked likewise. Audit the proposed label against its own reason and criteria: consistency=contradictory for an admitted missing criterion or invented exception, unknown for unresolved evidence, and consistent only when they agree. In phase=challenge, first inspect the pixels and then challenge firstReview rule labels, reasons and criteria. Explicitly check admissions of absent objects, darker lighting, stronger contrast, insufficient blur and future cropping; agreement with the first label alone is not verification. A prior contradiction that remains unresolved must never be declared consistent. '
const searchReviewEvidenceTail = 'Do not invent subject age, pose, identity or a minimum similarity score. Keep preferred/required strengths, alternative groups, weights and the acceptance threshold unchanged. Write concise evidence in Simplified Chinese.'

/** Historical search reviews keep their original free-text concern instructions. */
export const searchReviewEvidenceInstructions = searchReviewEvidenceCore + 'Report visible overlays, severe exposure/detail loss or other material inspection limitations in imageConcerns; these are review concerns, not invented style rules. Do not put permitted style differences, low preference scores or a preferred violation tolerated by frozen coverage in imageConcerns; retain those in criteria and scores. Compare such concerns with the reference pixels instead of demanding an idealized image. ' + searchReviewEvidenceTail

/** Classified concerns cannot add requirements absent from the frozen rules. */
export const classifiedSearchReviewEvidenceInstructions = searchReviewEvidenceCore + 'Classify each imageConcerns entry: overlay only for visible added watermarks or graphic overlays; unreadable-criterion only when missing pixel detail prevents evaluating a stated active criterion, citing its ruleId and marking that criterion unknown in ruleAudits; observation for all other notes. Normal fog, depth-of-field blur, reference-like softness, unrequested fine detail, unknown capture time or lighting direction, permitted style differences and preferred violations tolerated by frozen coverage are not global inspection blockers. Keep style differences in criteria and scores. Compare image quality with the reference pixels rather than demanding an idealized image. ' + searchReviewEvidenceTail

/** Aesthetic search reviews pair style-rule auditing with editorial photography and wallpaper usability checks. */
export const aestheticSearchReviewEvidenceInstructions = searchReviewEvidenceCore + 'Classify each imageConcerns entry: overlay only for visible added watermarks or graphic overlays; unreadable-criterion only when missing pixel detail prevents evaluating a stated active criterion, citing its ruleId and marking that criterion unknown in ruleAudits; quality-blocker for clear aesthetic, photographic or wallpaper usability defects relative to the reference standard (such as unintended black-and-white/grayscale against a color reference, a severely clipped or beheaded subject, messy distracting clutter/crowds, severe overexposure/underexposure, heavy blur/noise, or awkward amateur snapshot framing); observation for minor non-blocking notes. Normal intentional bokeh or natural film grain that matches the reference is not a quality-blocker. Mark not-applicable only when a rule condition genuinely does not arise on an otherwise matching candidate (such as a splash-droplet texture clause on a calm scene); never use not-applicable to excuse a missing main subject or mismatched orientation/framing (an empty landscape against a vertical portrait reference must be violated with cropPotential="infeasible"). Judge cropPotential honestly for a clean vertical 9:16 mobile wallpaper without cutting essential subject edges or headtops; mark wide or tightly cropped frames that cannot cleanly adapt as cropPotential="infeasible". ' + searchReviewEvidenceTail

/** Subject matching is evaluated independently of declared rule results. */
export const referenceSubjectReviewInstructions = 'First identify the core focal category in the relevant positive reference group and in the candidate pixels. Report both categories, status and a concise visual reason in searchEvidence.referenceSubjectMatch. The intended broad category must be the focal subject: an underwater human is not an otter and flowers are not a bowl of fruit. Preserve that category without requiring incidental props, exact identity, action or fine-grained species or model details unless the task explicitly requires them. Compare with the applicable positive group; negative references and unrelated alternative groups do not define the required category. Use unknown if the pixels or applicable group cannot resolve the comparison. A mismatch is irrelevant and an unresolved comparison is unknown for taskRelevance. Keep ruleResults and subjectFocus limited to the actual requested rules.'

/** New review instructions keep subject requirements owned by the task and declared rules. */
export const currentAestheticSearchReviewInstructions = aestheticSearchReviewEvidenceInstructions
  .replace('do not omit references or treat reference objects as mandatory candidate content.', 'do not omit references. Incidental reference objects do not create style rules.')
  .replace('never use not-applicable to excuse a missing main subject or mismatched orientation/framing (an empty landscape against a vertical portrait reference must be violated with cropPotential="infeasible").', 'never use not-applicable to excuse a violated active subject or orientation rule.')
  .replace('Judge cropPotential honestly for a clean vertical 9:16 mobile wallpaper without cutting essential subject edges or headtops; mark wide or tightly cropped frames that cannot cleanly adapt as cropPotential="infeasible".', 'Judge cropPotential against any supplied output geometry without cutting essential subjects. If the task supplies no target geometry, assess the candidate against its requested output.')

/** @param evidence Parsed model evidence. @param results Proposed labels for the same requested rules. @param options Frozen conflict tolerance and unreadable-criterion scope. Omission retains image-wide concern handling. @returns Unresolved clause and image concerns for qualification. */
export function searchReviewIssues(evidence: SearchReviewEvidence, results: readonly { ruleId: string; status: string }[], options?: { evidenceVersion?: number; scopeUnreadableCriteria?: boolean }): string[] {
  const labels = Object.fromEntries(results.map(result => [result.ruleId, result.status]))
  const issues = evidence.ruleAudits.flatMap(audit => {
    const label = labels[audit.ruleId]
    const supported = label === 'satisfied' ? audit.criteria.some(item => item.status === 'satisfied') && audit.criteria.every(item => item.status === 'satisfied' || item.status === 'not-applicable')
      : label === 'violated' ? audit.criteria.some(item => item.status === 'violated')
        : label === 'not-applicable' ? audit.criteria.every(item => item.status === 'not-applicable')
          : true
    const consistencyOk = audit.consistency === 'consistent' || (options?.evidenceVersion === 3 || options?.evidenceVersion === 4) && label === 'violated' && supported && audit.consistency === 'unknown'
    return !consistencyOk || !supported ? [`search-evidence-conflict:${audit.ruleId}`] : []
  })
  const unreadableRules = new Set<string>()
  let blocked = false
  for (const concern of evidence.imageConcerns) {
    if (typeof concern === 'string') blocked = true
    else if (options?.scopeUnreadableCriteria && concern.kind === 'unreadable-criterion') unreadableRules.add(concern.ruleId)
    else if (concern.kind !== 'observation') blocked = true
  }
  return [...issues, ...[...unreadableRules].map(id => `search-unreadable-criterion:${id}`), ...(blocked ? ['search-image-concern'] : [])]
}
