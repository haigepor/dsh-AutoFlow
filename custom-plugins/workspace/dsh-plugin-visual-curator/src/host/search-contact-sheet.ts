/** Contact sheet composition and comparative ranking for finalized search candidates. */
import { createHash } from 'node:crypto'
import sharp from 'sharp'
import type { Assessment, StyleStandard } from '../shared/model.ts'
import type { ContactSheetCalibrationResult, ContactSheetSlot, ContactSheetStyleGateResult, ContactSheetStyleGateVerdict } from '../media/contact-sheet-calibration.ts'
import { invalidInput } from '../media/errors.ts'
import { searchRankScore, searchSimilarity, type SearchQualityPolicy } from './search-quality.ts'

type Pixels = { bytes: Uint8Array; mime: string }
type Recipe = StyleStandard['recipe']
const background = '#141416'

/** @param reference Positive style reference. @param candidates Numbered candidate pixels. @param options Model limits; minCandidates defaults to two, or explicitly permits one for style membership review. @returns A labeled JPEG, exact candidate mapping and pixel digest. */
export async function composeSearchContactSheet(reference: Pixels, candidates: readonly (Pixels & { imageVersionId: string })[], options?: { maxDimension?: number; maxBytes?: number; minCandidates?: 1 | 2 }): Promise<{ bytes: Uint8Array; mime: 'image/jpeg'; width: number; height: number; slots: ContactSheetSlot[]; sheetDigest: string }> {
  const maxDimension = Math.min(2048, options?.maxDimension ?? 2048)
  const maxBytes = options?.maxBytes ?? Number.MAX_SAFE_INTEGER
  const minCandidates = options?.minCandidates ?? 2
  const slots = candidates.map(({ imageVersionId }, index) => ({ slot: `#${String(index + 1).padStart(2, '0')}`, imageVersionId }))
  if (slots.length < minCandidates || slots.length > 24 || new Set(slots.map(slot => slot.imageVersionId)).size !== slots.length
    || !Number.isSafeInteger(maxDimension) || maxDimension < 160 || !Number.isSafeInteger(maxBytes) || maxBytes < 1) {
    throw invalidInput('The contact sheet candidate count or output limits are invalid.')
  }
  const images = [{ ...reference, slot: 'REF' }, ...candidates.map((image, index) => ({ ...image, slot: slots[index]!.slot }))]
  const columns = Math.ceil(Math.sqrt(images.length)), rows = Math.ceil(images.length / columns)
  for (const scale of [1, 0.8, 0.64, 0.5]) {
    const cell = Math.floor(maxDimension * scale / columns)
    if (cell < 32) break
    const width = columns * cell, height = rows * cell
    const gap = Math.max(2, Math.floor(cell / 50)), badge = Math.max(12, Math.floor(cell / 11))
    const tiles = await Promise.all(images.map(async ({ bytes, slot }, index) => {
      const caption = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${cell}" height="${badge}"><text x="${gap}" y="${Math.floor(badge * 0.76)}" font-family="sans-serif" font-weight="bold" font-size="${Math.floor(badge * 0.68)}" fill="#ffffff">${slot}</text></svg>`)
      const tile = await sharp(bytes).rotate().resize(cell - 2 * gap, cell - badge - 2 * gap, { fit: 'contain', background }).flatten({ background }).toBuffer()
      const left = index % columns * cell, top = Math.floor(index / columns) * cell
      return [{ input: caption, left, top }, { input: tile, left: left + gap, top: top + badge + gap }]
    }))
    const sheet = sharp({ create: { width, height, channels: 3, background } }).composite(tiles.flat())
    for (const quality of [86, 78, 70, 62]) {
      const bytes = await sheet.clone().jpeg({ quality, chromaSubsampling: '4:4:4' }).toBuffer()
      if (bytes.length <= maxBytes) return { bytes, mime: 'image/jpeg', width, height, slots, sheetDigest: createHash('sha256').update(bytes).digest('hex') }
    }
  }
  throw invalidInput('The visual search contact sheet exceeds the model image byte limit.')
}

/** Comparative tier adjustments for candidates that survive calibration. */
export const CONTACT_SHEET_TIER_BONUS = { A: 0.15, B: 0.05, C: -0.08 } as const

type CalibrationItem = ContactSheetCalibrationResult['items'][number]

/** @param item Comparative scores and retained tier. @param baseSearchSimilarity Normalized single-image score. @param directCropBonus Frozen bonus for direct crop. @returns Final comparable calibration score. */
export function contactSheetCalibratedScore(item: Pick<CalibrationItem, 'styleCoherence' | 'wallpaperCraft'> & { tier: keyof typeof CONTACT_SHEET_TIER_BONUS }, baseSearchSimilarity: number, directCropBonus: number): number {
  return 0.60 * (0.55 * item.styleCoherence + 0.45 * item.wallpaperCraft) + 0.40 * baseSearchSimilarity + CONTACT_SHEET_TIER_BONUS[item.tier] + directCropBonus
}

/** @param candidates Finalized per-image assessments. @param calibration Validated comparative output. @param recipe Frozen preference weights. @param quality Frozen rules for the base ranking. @returns Exclusions, scores, tiers and ordered calibrated survivors. */
export function applyContactSheetCalibration(candidates: readonly Assessment[], calibration: ContactSheetCalibrationResult, recipe: Recipe, quality: SearchQualityPolicy) {
  const byId = new Map(candidates.map(item => [item.imageVersionId, item]))
  const excludedIds: string[] = [], scores: Record<string, number> = {}, tiers: Record<string, CalibrationItem['tier']> = {}
  const rankedSurvivors: Assessment[] = []
  for (const item of calibration.items) {
    const assessment = byId.get(item.imageVersionId)
    if (!assessment) throw invalidInput('A contact sheet item does not have a finalized assessment.')
    tiers[item.imageVersionId] = item.tier
    if (item.tier === 'D') { excludedIds.push(item.imageVersionId); continue }
    const similarity = searchSimilarity(assessment, recipe)
    scores[item.imageVersionId] = contactSheetCalibratedScore({ ...item, tier: item.tier }, similarity, searchRankScore(assessment, recipe, quality) - similarity)
    rankedSurvivors.push(assessment)
  }
  rankedSurvivors.sort((a, b) => scores[b.imageVersionId]! - scores[a.imageVersionId]!
    || searchRankScore(b, recipe, quality) - searchRankScore(a, recipe, quality) || a.imageVersionId.localeCompare(b.imageVersionId, 'en'))
  return { excludedIds, scores, tiers, rankedSurvivors }
}

type StyleGateItem = ContactSheetStyleGateResult['items'][number]

/** Model evidence retained alongside the decision enforced by the search. */
export type ContactSheetStyleGateAuditItem = StyleGateItem & {
  modelVerdict: ContactSheetStyleGateVerdict
  effectiveVerdict: ContactSheetStyleGateVerdict
  axisContradiction: boolean
}

/** @param item Comparative style and wallpaper scores for an effective fit. @param baseSearchSimilarity Normalized single-image score. @param directCropBonus Frozen bonus for direct crop. @returns Ranking score without categorical tier adjustments. */
export function contactSheetStyleGateScore(item: Pick<StyleGateItem, 'styleCoherence' | 'wallpaperCraft'>, baseSearchSimilarity: number, directCropBonus: number): number {
  return 0.60 * (0.55 * item.styleCoherence + 0.45 * item.wallpaperCraft) + 0.40 * baseSearchSimilarity + directCropBonus
}

/** @param candidates Finalized per-image assessments. @param calibration Validated complete style membership review. @param recipe Frozen preference weights. @param quality Frozen base ranking policy. @returns Evidence and effective verdicts for all reviewed candidates, with scores and ordered survivors only for effective fits. @throws MediaError if a reviewed image lacks a finalized assessment. */
export function applyContactSheetStyleGate(candidates: readonly Assessment[], calibration: ContactSheetStyleGateResult, recipe: Recipe, quality: SearchQualityPolicy) {
  const byId = new Map(candidates.map(item => [item.imageVersionId, item]))
  const excludedIds: string[] = [], scores: Record<string, number> = {}
  const verdicts: Record<string, ContactSheetStyleGateVerdict> = {}
  const items: Record<string, ContactSheetStyleGateAuditItem> = {}
  const rankedSurvivors: Assessment[] = []
  for (const item of calibration.items) {
    const assessment = byId.get(item.imageVersionId)
    if (!assessment) throw invalidInput('A contact sheet item does not have a finalized assessment.')
    const statuses = Object.values(item.axes)
    const hasMismatch = statuses.includes('mismatch'), hasUnknown = statuses.includes('unknown')
    const axisContradiction = item.verdict === 'fit' && (item.hasBlockingDefect || hasMismatch || hasUnknown)
    const effectiveVerdict = item.verdict === 'fit'
      ? item.hasBlockingDefect || hasMismatch ? 'mismatch' : hasUnknown ? 'unknown' : 'fit'
      : item.verdict
    verdicts[item.imageVersionId] = effectiveVerdict
    items[item.imageVersionId] = { ...item, modelVerdict: item.verdict, effectiveVerdict, axisContradiction }
    if (effectiveVerdict !== 'fit') { excludedIds.push(item.imageVersionId); continue }
    const similarity = searchSimilarity(assessment, recipe)
    scores[item.imageVersionId] = contactSheetStyleGateScore(item, similarity, searchRankScore(assessment, recipe, quality) - similarity)
    rankedSurvivors.push(assessment)
  }
  rankedSurvivors.sort((a, b) => scores[b.imageVersionId]! - scores[a.imageVersionId]!
    || searchRankScore(b, recipe, quality) - searchRankScore(a, recipe, quality) || a.imageVersionId.localeCompare(b.imageVersionId, 'en'))
  return { excludedIds, scores, verdicts, items, rankedSurvivors }
}
