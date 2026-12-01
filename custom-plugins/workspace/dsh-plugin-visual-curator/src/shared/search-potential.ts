/** Crop proposals remain unqualified until actual output pixels pass review. */
import { z } from 'zod'
import { normalizedRectSchema } from './model.ts'

/** Candidate-relative crop and complete visible-subject bounds supplied in the existing review. */
export const searchCropPlanSchema = z.strictObject({ cropRect: normalizedRectSchema, protectedRegion: normalizedRectSchema, repairableRuleIds: z.array(z.string().min(1)).min(1), reason: z.string().trim().min(1).max(1024) })
/** Saved potential never replaces the raw review or grants a qualified selection. */
export const searchPotentialSchema = searchCropPlanSchema.extend({ version: z.literal('crop-potential-v1'), sourceVerdict: z.enum(['pass', 'reject', 'needs-review']), unresolvedRuleIds: z.array(z.string()), expectedWidth: z.number().int().positive(), expectedHeight: z.number().int().positive(), dimensionsVerified: z.boolean() })
/** Read-only crop proposal shown beside its original assessment. */
export type SearchPotential = z.infer<typeof searchPotentialSchema>
