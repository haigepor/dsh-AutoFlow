/** Model output and candidate identities for one visual search calibration. */
import { z } from 'zod'
import { MediaError } from './errors.ts'

/** A numbered candidate in the composed grid. */
export interface ContactSheetSlot { slot: string; imageVersionId: string }

/** A candidate's comparative style and wallpaper scores. */
export const contactSheetCalibrationItemSchema = z.strictObject({
  slot: z.string(), imageVersionId: z.string(), tier: z.enum(['A', 'B', 'C', 'D']),
  styleCoherence: z.number().min(0).max(1), wallpaperCraft: z.number().min(0).max(1), reason: z.string().min(1).max(400),
})

/** A complete comparative review of one contact sheet. */
export const contactSheetCalibrationSchema = z.strictObject({
  summary: z.string().min(1).max(600), items: z.array(contactSheetCalibrationItemSchema).min(1).max(24),
})

/** Validated comparative review. */
export type ContactSheetCalibrationResult = z.infer<typeof contactSheetCalibrationSchema>

/** @param raw Model output. @param expectedSlots Identities printed in the sheet. @returns The complete review with exactly one result per printed slot and identity. */
export function decodeContactSheetCalibration(raw: unknown, expectedSlots: readonly ContactSheetSlot[]): ContactSheetCalibrationResult {
  const result = contactSheetCalibrationSchema.safeParse(raw)
  const expected = new Map(expectedSlots.map(({ slot, imageVersionId }) => [slot, imageVersionId]))
  if (result.success && result.data.items.length === expectedSlots.length && expected.size === expectedSlots.length
    && new Set(result.data.items.map(item => item.imageVersionId)).size === expectedSlots.length
    && result.data.items.every(item => expected.get(item.slot) === item.imageVersionId && expected.delete(item.slot))) {
    return result.data
  }
  throw new MediaError('vision-invalid-response', 'reviewing', false, 'The contact sheet review does not match its candidate slots.', 'Retry the search calibration.')
}

/** Evidence status for one candidate's comparison with the reference. */
export const contactSheetAxisStatusSchema = z.enum(['match', 'partial', 'mismatch', 'unknown'])

/** Independent visual comparisons required for every style verdict. */
export const contactSheetAxesSchema = z.strictObject({
  viewpointAndMedium: contactSheetAxisStatusSchema,
  subjectScaleAndVisibility: contactSheetAxisStatusSchema,
  spatialAndSceneStructure: contactSheetAxisStatusSchema,
  lightingPaletteAndCraft: contactSheetAxisStatusSchema,
})

/** Candidate style membership before ranking. */
export const contactSheetStyleGateVerdictSchema = z.enum(['fit', 'compromise', 'mismatch', 'unknown'])

/** A flat candidate review with explicit visual evidence and blocking defects. */
export const contactSheetStyleGateItemSchema = z.strictObject({
  slot: z.string().trim().min(1),
  imageVersionId: z.string().trim().min(1),
  candidateVisualSummary: z.string().trim().min(1).max(200),
  axes: contactSheetAxesSchema,
  hasBlockingDefect: z.boolean(),
  blockingDefectNote: z.string().trim().min(1).max(240).nullable(),
  verdict: contactSheetStyleGateVerdictSchema,
  styleCoherence: z.number().finite().min(0).max(1),
  wallpaperCraft: z.number().finite().min(0).max(1),
  reason: z.string().trim().min(1).max(300),
}).superRefine((item, ctx) => {
  if (item.hasBlockingDefect !== (item.blockingDefectNote !== null)) {
    ctx.addIssue({ code: 'custom', path: ['blockingDefectNote'], message: 'A blocking defect requires a note; a candidate without a blocking defect requires null.' })
  }
})

/** Complete style membership review of the printed contact sheet. */
export const contactSheetStyleGateSchema = z.strictObject({
  summary: z.string().trim().min(1).max(600),
  items: z.array(contactSheetStyleGateItemSchema).min(1).max(24),
})

/** Validated style membership review. */
export type ContactSheetStyleGateResult = z.infer<typeof contactSheetStyleGateSchema>
/** Model or reconciled style membership decision. */
export type ContactSheetStyleGateVerdict = z.infer<typeof contactSheetStyleGateVerdictSchema>
/** Candidate evidence for the four required visual comparisons. */
export type ContactSheetAxes = z.infer<typeof contactSheetAxesSchema>

/** @param raw Model output. @param expectedSlots Exact identities printed in the sheet. @returns A complete review with unique slots and image identities. @throws Retryable MediaError with retained output and validation issues when output or candidate identities are invalid. */
export function decodeContactSheetStyleGate(raw: unknown, expectedSlots: readonly ContactSheetSlot[]): ContactSheetStyleGateResult {
  const result = contactSheetStyleGateSchema.safeParse(raw)
  const expected = new Map(expectedSlots.map(({ slot, imageVersionId }) => [slot, imageVersionId]))
  const issues = result.success ? [] : result.error.issues.map(issue => `${issue.code}:${issue.path.join('.')}`)
  if (expectedSlots.length === 0 || expectedSlots.length > 24 || expected.size !== expectedSlots.length
    || new Set(expectedSlots.map(item => item.imageVersionId)).size !== expectedSlots.length
    || expectedSlots.some(item => item.slot.trim().length === 0 || item.imageVersionId.trim().length === 0)) {
    issues.push('invalid-expected-identities')
  }
  if (result.success && (result.data.items.length !== expectedSlots.length
    || new Set(result.data.items.map(item => item.slot)).size !== expectedSlots.length
    || new Set(result.data.items.map(item => item.imageVersionId)).size !== expectedSlots.length
    || result.data.items.some(item => expected.get(item.slot) !== item.imageVersionId))) {
    issues.push('candidate-identity-mismatch')
  }
  if (result.success && issues.length === 0) return result.data
  throw new MediaError('vision-invalid-output', 'reviewing', true,
    'The contact sheet style review does not match its required fields or candidate identities.',
    'Retry the search calibration using the saved candidate sheet.', { modelOutput: raw, issues })
}
