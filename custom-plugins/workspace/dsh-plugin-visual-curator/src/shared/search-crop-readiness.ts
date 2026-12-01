/** Linked searches freeze lock-screen geometry and ranking separately from style requirements. */
import { z } from 'zod'

/** Deployment choices apply to new linked searches; off retains the existing search policy. */
export const searchCropReadinessSettingsSchema = z.strictObject({
  mode: z.enum(['off', 'prioritize']).default('prioritize'),
  directBonus: z.number().min(0).max(1).default(0.08),
  preserveReferenceSubject: z.boolean().default(true),
})

/** Saved target dimensions and subject intent are immutable for this search and its independent reviews. */
export const searchCropReadinessPolicySchema = z.strictObject({
  version: z.literal('lockscreen-crop-v1'),
  safeTopRatio: z.number().min(0).lt(1),
  targetAspectRatio: z.number().finite().positive(),
  directBonus: searchCropReadinessSettingsSchema.shape.directBonus.unwrap(),
  preserveReferenceSubject: z.boolean(),
})

/** Task-owned target geometry and additional matching requirement; absent for historical and search-only tasks. */
export type SearchCropReadinessPolicy = z.infer<typeof searchCropReadinessPolicySchema>
