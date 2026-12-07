/** Recorded inputs and results for the source-only crop test. */
import * as z from 'zod'

const visionModel = z.strictObject({ provider: z.string().min(1), model: z.string().min(1) })
export const cropTestSelectionSchema = z.strictObject({ workspaceId: z.string().min(1).optional(), model: visionModel.optional() })
export const cropTestOptionsSchema = z.strictObject({
  workspaces: z.array(z.strictObject({ id: z.string(), title: z.string(), path: z.string() })),
  models: z.array(visionModel.extend({ label: z.string() })),
  defaultWorkspaceId: z.string().optional(), defaultModel: visionModel.optional(),
})
export const cropTestBindingSchema = visionModel.extend({
  sessionId: z.string().uuid(), workspaceId: z.string().min(1), workspacePath: z.string().min(1),
  reasoningEffort: z.string().min(1).optional(),
  kind: z.literal('expansion').optional(),
})
export const cropTestViewSchema = cropTestBindingSchema.pick({ sessionId: true, workspaceId: true, provider: true, model: true })
export const cropTestRectSchema = z.strictObject({ left: z.number().int().nonnegative(), top: z.number().int().nonnegative(), width: z.number().int().positive(), height: z.number().int().positive() })
const unitRect = z.strictObject({
  x: z.number().min(0).max(1), y: z.number().min(0).max(1),
  width: z.number().positive().max(1), height: z.number().positive().max(1),
}).refine(rect => rect.x + rect.width <= 1.000001 && rect.y + rect.height <= 1.000001, 'Keep the entire rectangle within the normalized source.')
const observations = {
  subjectRegions: z.array(z.strictObject({
    name: z.string().trim().min(1).max(120), role: z.enum(['subject', 'critical']),
    safetyClass: z.enum(['general', 'automobile']), rect: unitRect,
  })).min(1).max(24),
  summary: z.string().trim().min(1).max(1200),
  edges: z.array(z.strictObject({
    id: z.string().min(1).max(64), result: z.enum(['clear', 'contains-subject', 'unknown']),
    part: z.string().trim().min(1).max(120).optional(),
  })).max(8).optional(),
}
export const cropTestProposalSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('crop'), left: cropTestRectSchema.shape.left, top: cropTestRectSchema.shape.top, width: cropTestRectSchema.shape.width, ...observations }),
  z.strictObject({ kind: z.literal('no-crop'), ...observations }),
])
export const cropTestItemSchema = z.strictObject({
  revision: z.number().int().positive(), requestId: z.string().optional(),
  turn: z.number().int().nonnegative().optional(),
  phase: z.enum(['queued', 'analyzing', 'checking', 'cropping', 'ready', 'source-clipped', 'needs-expansion', 'needs-evidence', 'failed']),
  summary: z.string().optional(), previewId: z.string().optional(), crop: cropTestRectSchema.optional(),
  evidence: cropTestProposalSchema.optional(), checked: cropTestProposalSchema.optional(),
})

export type CropTestSelection = z.infer<typeof cropTestSelectionSchema>
export type CropTestOptions = z.infer<typeof cropTestOptionsSchema>
export type CropTestBinding = z.infer<typeof cropTestBindingSchema>
export type CropTestProposal = z.infer<typeof cropTestProposalSchema>
export type CropTestRect = z.infer<typeof cropTestRectSchema>
export type CropTestItem = z.infer<typeof cropTestItemSchema>
