/** Verdicts and evidence retained for existing-image review in an expansion test. */
import * as z from 'zod'
import { normalizedRectSchema } from './model.ts'

/** Program-owned checks. Coverage is a fraction of an independently measured rectangle. */
export const previewQualityReviewResultSchema = z.strictObject({
  verdict: z.enum(['pass', 'reject', 'needs-review']),
  checks: z.array(z.strictObject({
    kind: z.enum(['subject', 'critical', 'seam', 'quality']),
    name: z.string().min(1),
    status: z.enum(['pass', 'fail', 'unknown']),
    reason: z.string().min(1),
    coverage: z.number().min(0).max(1).optional(),
    rect: normalizedRectSchema.optional(),
  })).min(1),
})

/** Review of an immutable source/preview pair before delivery or resolution processing. */
export type PreviewQualityReviewResult = z.infer<typeof previewQualityReviewResultSchema>
