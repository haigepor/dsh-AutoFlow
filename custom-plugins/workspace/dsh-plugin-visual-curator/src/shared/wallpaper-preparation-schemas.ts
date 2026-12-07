/** Schemas for preparation receipts interpreted by the Host and conversation UI. */
import * as z from 'zod'
import { cropTestBindingSchema, cropTestProposalSchema, cropTestRectSchema } from './crop-test.ts'
import { wallpaperObservedSourceIntentSchema, wallpaperSourceMediumSchema } from './wallpaper-source-intent.ts'

const wallpaperPreparationTextSchema = z.string().trim().min(1).max(1200)
const entityId = z.string().regex(/^[a-z0-9][a-z0-9-]{0,63}$/)
const normalizedRect = z.strictObject({
  x: z.number().min(0).max(1), y: z.number().min(0).max(1),
  width: z.number().positive().max(1), height: z.number().positive().max(1),
}).refine(rect => rect.x + rect.width <= 1 && rect.y + rect.height <= 1, 'Rect must stay inside the oriented original.')
const entity = z.strictObject({
  entityId, name: wallpaperPreparationTextSchema, role: z.enum(['primary', 'critical-part', 'supporting']),
  safetyClass: z.enum(['general', 'automobile']), rect: normalizedRect,
  evidence: wallpaperPreparationTextSchema, sourceIntent: wallpaperObservedSourceIntentSchema,
})

/** Original-image observations usable by both crop and expansion. */
export const wallpaperPreparationObservationSchema = z.strictObject({
  mode: z.enum(['single', 'group', 'scene', 'abstract', 'uncertain']),
  subject: wallpaperPreparationTextSchema, evidence: wallpaperPreparationTextSchema, sourceMedium: wallpaperSourceMediumSchema,
  objectRoles: z.array(entity).max(24), uncertainties: z.array(wallpaperPreparationTextSchema).max(16),
}).superRefine((data, ctx) => {
  if (new Set(data.objectRoles.map(row => row.entityId)).size !== data.objectRoles.length) {
    ctx.addIssue({ code: 'custom', path: ['objectRoles'], message: 'Use a distinct entityId for every object.' })
  }
  if ((data.mode === 'single' || data.mode === 'group') && !data.objectRoles.some(row => row.role === 'primary')) {
    ctx.addIssue({ code: 'custom', path: ['objectRoles'], message: 'Identify the main subject in a single or group composition.' })
  }
  if (data.objectRoles.some(row => row.safetyClass === 'automobile' && row.role === 'supporting')) {
    ctx.addIssue({ code: 'custom', path: ['objectRoles'], message: 'A vehicle receiving automobile safety cannot be a supporting prop.' })
  }
})
export type WallpaperPreparationObservation = z.infer<typeof wallpaperPreparationObservationSchema>

const wallpaperPreparationFindingSchema = z.strictObject({
  id: z.string().min(1).max(64), result: z.enum(['clear', 'contains-subject', 'unknown']),
  entityId: entityId.optional(), part: wallpaperPreparationTextSchema.optional(),
  rect: normalizedRect.optional().describe('Corrected complete source outline for a named entity visible in this strip. Original-frame clear can correct an underestimated box without claiming a source cutoff; discard clear cannot contain a correction.'),
}).superRefine((value, ctx) => {
  if (value.result !== 'clear' && !value.part) ctx.addIssue({ code: 'custom', path: ['part'], message: 'Name the visible part or uncertainty.' })
  if (value.rect && (!value.entityId || !value.part || value.result === 'unknown' || value.result === 'clear' && !value.id.startsWith('original-'))) {
    ctx.addIssue({ code: 'custom', path: ['rect'], message: 'A corrected rectangle must belong to a named subject found in the strip.' })
  }
})

/** One decision per requested original-frame or discard strip. */
export const wallpaperPreparationEdgesSchema = z.strictObject({ findings: z.array(wallpaperPreparationFindingSchema).min(1).max(8), summary: wallpaperPreparationTextSchema })
export type WallpaperPreparationEdge = z.infer<typeof wallpaperPreparationFindingSchema>
export type WallpaperPreparationEdges = z.infer<typeof wallpaperPreparationEdgesSchema>

/** The expansion worker adds the observed background facts only. */
export const wallpaperPreparationExpansionSchema = z.strictObject({
  backgroundBrief: z.strictObject({ version: z.literal('background-only-v1'), setting: wallpaperPreparationTextSchema, light: wallpaperPreparationTextSchema, palette: wallpaperPreparationTextSchema, texture: wallpaperPreparationTextSchema, perspective: wallpaperPreparationTextSchema }),
  summary: wallpaperPreparationTextSchema,
})
export type WallpaperPreparationExpansion = z.infer<typeof wallpaperPreparationExpansionSchema>

/** Native batch root and its vision worker. Older batches reserve distinct IDs for the two roles. */
export const wallpaperPreparationBindingSchema = cropTestBindingSchema.omit({ kind: true }).extend({
  title: z.string().min(1), cropSessionId: z.string().uuid(), expansionSessionId: z.string().uuid(),
})
export type WallpaperPreparationBinding = z.infer<typeof wallpaperPreparationBindingSchema>

/** Phases shown on preparation canvases. Pixel publication follows a successful decision. */
export const wallpaperPreparationPhaseSchema = z.enum([
  'queued', 'observing', 'checking', 'cropping', 'planning-expansion',
  'waiting-generation', 'crop-ready', 'expansion-ready', 'source-clipped', 'needs-evidence', 'failed',
])
const cropCheck = z.strictObject({ crop: cropTestRectSchema, findings: z.array(wallpaperPreparationFindingSchema).max(4), summary: wallpaperPreparationTextSchema })
const preparationReceipt = z.strictObject({
  requestId: z.string().min(1), childSessionId: z.string().uuid(), callId: z.string().min(1),
  turn: z.number().int().nonnegative(), stage: z.enum(['observation', 'edges', 'expansion']),
})
const priorCrop = z.strictObject({
  runId: z.string().min(1), previewId: z.string().min(1), crop: cropTestRectSchema,
  subjectRegions: cropTestProposalSchema.options[0].shape.subjectRegions,
})

/** Previously published crop and source observations, already matched to the new input and template. */
export type WallpaperPreparationPriorCrop = z.infer<typeof priorCrop>

/** Frozen calibration instruction format. */
export const calibrationInstructions = z.strictObject({
  version: z.literal('wallpaper-preparation-calibration-v1'), text: z.string().min(1),
})
/** Frozen critical safety instruction format. */
export const criticalSafetyInstructions = z.strictObject({
  version: z.enum(['wallpaper-preparation-critical-safety-v1', 'wallpaper-preparation-critical-safety-v2']), text: z.string().min(1),
})

/** Same-source evidence saved before it influences placement or a provider operation. */
export const wallpaperPreparationItemSchema = z.strictObject({
  version: z.literal('wallpaper-preparation-v1'), revision: z.number().int().positive(),
  sourceImageVersionId: z.string().min(1), sourceDigest: z.string().min(1),
  phase: wallpaperPreparationPhaseSchema, requestId: z.string().min(1).optional(), summary: wallpaperPreparationTextSchema.optional(),
  observation: wallpaperPreparationObservationSchema.optional(), originalEdges: z.array(wallpaperPreparationFindingSchema).max(4),
  cropChecks: z.array(cropCheck).max(3), crop: cropTestRectSchema.optional(),
  calibration: z.strictObject({
    prior: priorCrop, originalObservation: wallpaperPreparationObservationSchema,
    instructions: calibrationInstructions, completed: z.boolean(),
  }).optional(),
  criticalSafetyCheck: z.strictObject({
    safeSourceRect: cropTestRectSchema, evidenceDigest: z.string().min(1), findings: z.array(wallpaperPreparationFindingSchema).max(4),
    instructions: criticalSafetyInstructions, summary: wallpaperPreparationTextSchema,
  }).optional(),
  placementCheck: cropCheck.optional(),
  expansion: wallpaperPreparationExpansionSchema.optional(), receipts: z.array(preparationReceipt),
  previewId: z.string().min(1).optional(),
  historicalPreview: z.strictObject({ runId: z.string().min(1), imageVersionId: z.string().min(1), generationId: z.string().min(1).optional() }).optional(),
})
export type WallpaperPreparationItem = z.infer<typeof wallpaperPreparationItemSchema>
