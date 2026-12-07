/** Identifiers and native result fields shared by the workflow and its transcript. */
import * as z from 'zod'

/** Preset shared by the batch conversation and its vision specialist. */
export const WALLPAPER_PREPARATION_PRESET = 'visual-curator-wallpaper-preparation'
/** Preset IDs of continuable specialists in previously created batches. */
export const wallpaperSpecialistPresets = {
  crop: 'visual-curator-wallpaper-crop-specialist',
  expansion: 'visual-curator-wallpaper-expansion-specialist',
} as const
export const wallpaperDispatchTool = 'dispatch_wallpaper_step'
export const wallpaperEvidenceTool = 'submit_wallpaper_evidence'
export const wallpaperPreparationRequestPrefix = 'vc-wallpaper-preparation:'
export const wallpaperRequestMarker = 'Visual Curator work request: '

/** Successful tool result recorded by both the specialist and batch conversation. */
export const wallpaperNativeReceiptSchema = z.strictObject({
  kind: z.literal('wallpaper-preparation-receipt-v1'), requestId: z.string(), childSessionId: z.string(),
  callId: z.string(), turn: z.number().int().nonnegative(), proposal: z.json(),
})
export type WallpaperNativeReceipt = z.infer<typeof wallpaperNativeReceiptSchema>
