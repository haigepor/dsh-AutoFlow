/** Local mask corrections preserve semantic ownership and accepted evidence. */
import { isDeepStrictEqual } from 'node:util'
import * as z from 'zod'
import sharp from 'sharp'
import type { WallpaperObjectRole } from '../shared/wallpaper.ts'
import { sourceMaskAuditEntitySchema, sourceMaskPointCheckSchema, sourceMaskPointOwnerSchema, sourceSegmentationPromptsSchema, type sourceStructureEvidenceSchema } from '../shared/segmentation.ts'
import { contentDigest } from '../domain/repository.ts'

type Prompts = z.infer<typeof sourceSegmentationPromptsSchema>
type Audit = z.infer<typeof sourceMaskAuditEntitySchema>[]
type PixelEvidence = NonNullable<Audit[number]['pixelEvidence']>[number]
type SampleEvidence = { sampleId: string; kind: PixelEvidence['kind']; owner: z.infer<typeof sourceMaskPointOwnerSchema> }
type AuditSubmission = Omit<Audit[number], 'pixelEvidence'> & { pixelEvidence?: (PixelEvidence | SampleEvidence)[] | undefined }
type Structure = z.infer<typeof sourceStructureEvidenceSchema>

/** Measured rectangles encode integer pixel bounds; recover those edges before comparing a gap with its pixel tolerance. */
function maskSourceEdgeDistances(rect: WallpaperObjectRole['rect'], width: number, height: number) {
  return { left: Math.round(rect.x * width), top: Math.round(rect.y * height), right: width - Math.round((rect.x + rect.width) * width), bottom: height - Math.round((rect.y + rect.height) * height) }
}

/** A numbered source pixel; sourceOwner, when present, is an earlier source-only ownership finding retained for this review. */
export interface WallpaperMaskAuditPoint { pointId: string; entityId: string; point: { x: number; y: number }; sourceOwner?: z.infer<typeof sourceMaskPointOwnerSchema> }

/** @param roles Source identities, roles and preservation facts. @param structure Frozen semantic part ownership. @param identityVersion Explicit new receipts separate semantic identity from independently refined framing; absence retains historical digest computation. @returns Digest used both for local mask reuse and calibrated source measurements. */
export function wallpaperMaskIdentityDigest(roles: readonly WallpaperObjectRole[] | undefined, structure?: Structure, identityVersion?: 'semantic-parts-v1'): string {
  const identities = roles?.map(({ rect: _rect, ...identity }) => {
    if (!identityVersion) return identity
    const { sourceEdges: _edges, sourceIntent, ...entity } = identity
    return { ...entity, ...(sourceIntent ? { sourceIntent: { preserve: sourceIntent.preserve, relationships: sourceIntent.relationships } } : {}) }
  })
  return contentDigest(structure ? { roles: identities, structure } : identities)
}

/** @param roles Observed source identities and semantic preservation facts. @param masks Independently accepted full-source masks. @param geometry Source pixel dimensions. @param tolerancePixels Frozen source contact precision. @returns Source roles with measured extents and all measured frame contacts; framing interpretation remains separately reviewed. */
export function wallpaperMaskMeasuredRoles(roles: readonly WallpaperObjectRole[], masks: readonly { entityId: string; rect: WallpaperObjectRole['rect'] }[], geometry: { width: number; height: number }, tolerancePixels: number): WallpaperObjectRole[] {
  return roles.map(object => {
    const mask = masks.find(mask => mask.entityId === object.entityId)
    if (!mask) return object
    const distances = maskSourceEdgeDistances(mask.rect, geometry.width, geometry.height)
    const contacts = (['left', 'top', 'right', 'bottom'] as const).filter(edge => distances[edge] <= tolerancePixels)
    return { ...object, rect: mask.rect, sourceEdges: [...new Set([...object.sourceEdges, ...contacts])] }
  })
}

/** @param roles Measured source roles with accepted mask contacts. @param identityVersion New measured-contact receipt discriminator; omission retains historical inspection admission. @returns Protected contact sides whose framing interpretation still needs the native source-framing inspection. */
export function wallpaperMaskFramingEdges(roles: readonly WallpaperObjectRole[] | undefined, identityVersion?: 'semantic-parts-v1'): WallpaperObjectRole['sourceEdges'] {
  if (!identityVersion) return []
  return [...new Set(roles?.flatMap(object => object.role !== 'supporting' && object.sourceIntent?.visibility !== 'frame-cropped' && object.sourceIntent?.visibility !== 'damaged' ? object.sourceEdges : []) ?? [])]
}

/** @param entityId Frozen source entity. @param point Exact proposed source coordinate. @returns Stable semantic-check identity independent of list order or resampling. */
export function wallpaperMaskPointId(entityId: string, point: { x: number; y: number }) { return `${entityId}:P:${point.x}:${point.y}` }

/** @param entityIds Only changed masks in this review. @param structure Frozen visible-part ownership; absence permits inspection but forbids corrections. @param conflicts Actual opaque pixel claims requiring correction. @param points Exact positive source pixels requiring focused verdicts; omission retains legacy ROI validation. @param frameGaps Declared source contacts missing from measured mask pixels. @param ownershipEntityIds All visible identities available for explicit source ownership in new focused reviews. @param samples Supplied pixel patches bind new claims to their IDs; omission retains historical source-coordinate submissions. @returns Exact audit fields with source-coordinate correction validation. */
export function wallpaperSegmentationAuditSchema(entityIds: readonly string[], structure: Structure | undefined, conflicts: readonly WallpaperMaskConflict[] = [], points?: readonly WallpaperMaskAuditPoint[], frameGaps: readonly WallpaperMaskFrameGap[] = [], ownershipEntityIds?: readonly string[], samples?: readonly WallpaperMaskAuditPoint[]) {
  const entitySchema = samples ? sourceMaskAuditEntitySchema.extend({ pixelEvidence: z.array(z.strictObject({ sampleId: z.enum(samples.map(sample => sample.pointId)), kind: z.enum(['missing-part', 'wrong-entity', 'leakage']), owner: sourceMaskPointOwnerSchema })).max(8) }) : ownershipEntityIds ? sourceMaskAuditEntitySchema.required({ pixelEvidence: true }) : sourceMaskAuditEntitySchema
  const base = z.strictObject({ entities: z.array(entitySchema).length(entityIds.length) })
  const schema: z.ZodType<{ entities: AuditSubmission[]; pointChecks?: z.infer<typeof sourceMaskPointCheckSchema>[] }> = points ? base.extend({ pointChecks: z.array(ownershipEntityIds ? sourceMaskPointCheckSchema.required({ owner: true }) : sourceMaskPointCheckSchema).length(points.length) }) : base
  return schema.superRefine((value, context) => {
    if (new Set(value.entities.map(entity => entity.entityId)).size !== entityIds.length || value.entities.some(entity => !entityIds.includes(entity.entityId))) context.addIssue({ code: 'custom', path: ['entities'], message: 'Audit exactly the changed entity IDs; retain accepted neighbors.' })
    if (points && (!value.pointChecks || new Set(value.pointChecks.map(check => check.pointId)).size !== points.length || value.pointChecks.some(check => !points.some(point => point.pointId === check.pointId)))) context.addIssue({ code: 'custom', path: ['pointChecks'], message: 'Check exactly the supplied source-point patches.' })
    for (const [index, check] of (value.pointChecks ?? []).entries()) {
      if (!check.owner) continue
      const point = points?.find(point => point.pointId === check.pointId)
      const expected = check.owner.kind === 'uncertain' ? 'uncertain' : check.owner.kind === 'entity' && check.owner.entityId === point?.entityId ? 'inside' : 'outside'
      if (check.result !== expected || check.owner.kind === 'entity' && ownershipEntityIds && !ownershipEntityIds.includes(check.owner.entityId)) context.addIssue({ code: 'custom', path: ['pointChecks', index], message: 'Report the actual source owner: inside only for the proposed entity, outside for another entity or background, uncertain when ownership is unclear.' })
    }
    for (const [index, entity] of value.entities.entries()) {
      for (const [claimIndex, claim] of (entity.pixelEvidence ?? []).entries()) {
        if ('point' in claim) continue
        const sample = samples?.find(sample => sample.pointId === claim.sampleId)
        const expectedOwner = claim.owner.kind === 'entity' && claim.owner.entityId === entity.entityId
        if (sample?.sourceOwner && !isDeepStrictEqual(sample.sourceOwner, claim.owner)) context.addIssue({ code: 'custom', path: ['entities', index, 'pixelEvidence', claimIndex, 'owner'], message: 'Retain the prior source-only ownership finding for this exact pixel. Do not redefine its owner to justify a mask defect.' })
        if (sample?.entityId !== entity.entityId || claim.owner.kind === 'uncertain' || claim.owner.kind === 'entity' && !ownershipEntityIds?.includes(claim.owner.entityId) || expectedOwner !== (claim.kind === 'missing-part')) context.addIssue({ code: 'custom', path: ['entities', index, 'pixelEvidence', claimIndex], message: 'Use a sample from this mask. Missing parts must belong to this source entity; leakage or wrong-entity pixels must belong to another visible entity or background. Keep unclear ownership uncertain without correction.' })
      }
      if (entity.result === 'accepted' && entity.pixelEvidence?.length) context.addIssue({ code: 'custom', path: ['entities', index, 'pixelEvidence'], message: 'Accepted masks cannot retain a claimed pixel defect.' })
      if (ownershipEntityIds && (entity.result === 'wrong-entity' || entity.result === 'missing-parts') && !entity.pixelEvidence?.length) context.addIssue({ code: 'custom', path: ['entities', index, 'pixelEvidence'], message: 'Locate each claimed mask defect on original source pixels: missing-part must be unselected, wrong-entity or leakage must be selected. Use uncertain when no defect pixel can be located.' })
      const bad = value.pointChecks?.filter(check => check.result !== 'inside' && points?.some(point => point.pointId === check.pointId && point.entityId === entity.entityId)) ?? []
      if (entity.result === 'accepted' && bad.length) context.addIssue({ code: 'custom', path: ['entities', index, 'result'], message: 'Unconfirmed or outside positive pixels cannot receive acceptance.' })
      if (entity.correction && bad.some(check => check.result === 'outside' && !entity.correction?.negative.some(point => points?.some(prior => prior.pointId === check.pointId && prior.point.x === point.x && prior.point.y === point.y)))) context.addIssue({ code: 'custom', path: ['entities', index, 'correction'], message: 'Relabel each confirmed outside positive as an exclusion instead of retaining it.' })
      if (entity.result === 'accepted' && conflicts.some(conflict => conflict.entityIds.includes(entity.entityId))) context.addIssue({ code: 'custom', path: ['entities', index, 'result'], message: 'Resolve the actual cross-entity mask conflict with corrected points before acceptance.' })
      const missed = frameGaps.filter(gap => gap.entityId === entity.entityId)
      if (entity.result === 'accepted' && missed.length) context.addIssue({ code: 'custom', path: ['entities', index, 'result'], message: `The mask misses declared original-frame contact: ${missed.map(gap => `${gap.edge} by ${gap.gapPixels.toFixed(1)} source pixels`).join(', ')}. Verify that contact against the original source before correction. If it cannot be located, retain the frozen source facts, report uncertain without correction, and do not extend the mask into background to satisfy the declaration.` })
      const correction = entity.correction
      if (!correction) continue
      if (!structure) { context.addIssue({ code: 'custom', path: ['entities', index, 'correction'], message: 'A frozen source-part structure is required before correcting prompts. Retain an inspection-only finding without correction.' }); continue }
      const correctionPoints = [...correction.positive, ...correction.negative], roi = correction.roi
      if (entity.result === 'accepted' || !correctionPoints.length || roi.x + roi.width > 1 || roi.y + roi.height > 1 || !points && correctionPoints.some(point => point.x < roi.x || point.x > roi.x + roi.width || point.y < roi.y || point.y > roi.y + roi.height)) context.addIssue({ code: 'custom', path: ['entities', index, 'correction'], message: 'Only a failed entity may receive new points, all inside its actual source dispute ROI.' })
      if (correction.negative.some(point => correction.positive.some(other => point.x === other.x && point.y === other.y) || structure.version === 'entity-structure-v1' && structure.parts.some(part => part.entityId === entity.entityId && part.seed.x === point.x && part.seed.y === point.y))) context.addIssue({ code: 'custom', path: ['entities', index, 'correction'], message: 'Never exclude a frozen part seed or assign opposing labels to one pixel.' })
    }
  })
}

/** @param entities Submissions validated against these same sample IDs. @param samples Immutable original-pixel mappings; an empty list accompanies historical coordinate submissions. @returns Persisted source-coordinate evidence resolved by Host, without model-estimated coordinates. */
export function wallpaperMaskResolveAuditSamples(entities: readonly AuditSubmission[], samples: readonly WallpaperMaskAuditPoint[]): Audit {
  return entities.map(({ pixelEvidence, ...entity }) => ({ ...entity, ...(pixelEvidence ? { pixelEvidence: pixelEvidence.flatMap(claim => 'point' in claim ? [claim] : samples.filter(sample => sample.pointId === claim.sampleId).map(sample => ({ kind: claim.kind, point: sample.point, sampleId: claim.sampleId, owner: claim.owner }))) } : {}) }))
}

/** @param current Last saved prompt sets. @param audit Failed entities and local source-pixel corrections. @param structure Version 2 ownership permits resampling provisional points; omission or legacy seeds retain additive limits. @returns Changed entities only; empty means no new admissible evidence. */
export function wallpaperMaskRepairPrompts(current: Prompts, audit: readonly Pick<Audit[number], 'entityId' | 'result' | 'correction'>[], structure?: Structure): Prompts {
  return audit.flatMap(entity => {
    if (entity.result === 'accepted' || !entity.correction) return []
    const prior = current.find(prompt => prompt.entityId === entity.entityId)
    if (!prior) throw new Error('The validated mask audit has no source prompt identity.')
    const same = (a: { x: number; y: number }, b: { x: number; y: number }) => a.x === b.x && a.y === b.y
    const merge = (old: typeof prior.positive, added: typeof prior.positive, removed: typeof prior.positive) => {
      const merged = [...old.filter(point => !removed.some(other => same(point, other))), ...added].filter((point, index, points) => points.findIndex(other => same(point, other)) === index)
      if (merged.length <= 8 || structure?.version !== 'entity-structure-v2') return merged
      const selected = merged.filter(point => added.some(other => same(point, other)))
      const remaining = merged.filter(point => !selected.some(other => same(point, other)))
      // Keep every new correction and spread retained old samples across the visible entity.
      while (selected.length < 8 && remaining.length) {
        let farthestIndex = 0, maximumDistance = -1
        for (const [index, point] of remaining.entries()) {
          const distance = Math.min(...selected.map(other => (point.x - other.x) ** 2 + (point.y - other.y) ** 2))
          if (distance > maximumDistance) { farthestIndex = index; maximumDistance = distance }
        }
        selected.push(...remaining.splice(farthestIndex, 1))
      }
      return merged.filter(point => selected.some(other => same(point, other)))
    }
    const next = { entityId: prior.entityId, positive: merge(prior.positive, entity.correction.positive, entity.correction.negative), negative: merge(prior.negative, entity.correction.negative, entity.correction.positive) }
    if (!next.positive.length || next.positive.length > 8 || !next.negative.length || next.negative.length > 8 || isDeepStrictEqual(next, prior)) return []
    return [next]
  })
}

/** @param pixels Original-size single-channel binary mask. @param width Mask width. @param height Mask height. @param prompts Frozen positive/exclusion pixels. @returns Self-consistency findings only, never semantic approval. */
export function wallpaperMaskPointChecks(pixels: Uint8Array, width: number, height: number, prompts: Prompts[number]) {
  const selected = (point: { x: number; y: number }) => pixels[Math.min(height - 1, Math.floor(point.y * height)) * width + Math.min(width - 1, Math.floor(point.x * width))] === 255
  return { missingPositive: prompts.positive.filter(point => !selected(point)), selectedNegative: prompts.negative.filter(selected) }
}

/** @param pixels Original-size single-channel binary mask. @param width Source width. @param height Source height. @param evidence Model-located source defects. @returns Claims contradicted by actual binary pixels; an empty result does not establish semantic ownership or completeness. */
export function wallpaperMaskAuditPixelContradictions(pixels: Uint8Array, width: number, height: number, evidence: NonNullable<Audit[number]['pixelEvidence']>) {
  return evidence.flatMap(claim => {
    const x = Math.min(width - 1, Math.floor(claim.point.x * width)), y = Math.min(height - 1, Math.floor(claim.point.y * height))
    const selected = pixels[y * width + x] === 255
    return selected === (claim.kind === 'missing-part') ? [{ ...claim, sourcePixel: { x, y, selected } }] : []
  })
}

/** Visible source pixels claimed by two independently owned entities. */
export interface WallpaperMaskConflict {
  entityIds: [string, string]
  intersectionPixels: number
  smallerMaskRatio: number
  roi: { x: number; y: number; width: number; height: number }
}

/** @param masks Original-size binary candidates. @param width Source width. @param height Source height. @param maximumRatio Frozen overlap allowance. @param structure Frozen ownership and explicit transparent relationships. @returns Conflicts requiring point correction, excluding authorized transparent overlap. */
export function wallpaperMaskConflicts(masks: readonly { entityId: string; pixels: Uint8Array }[], width: number, height: number, maximumRatio: number, structure: Structure): WallpaperMaskConflict[] {
  const candidates = masks.map(mask => { let count = 0; for (const value of mask.pixels) if (value === 255) count++; return { ...mask, foregroundPixels: count } })
  const conflicts: WallpaperMaskConflict[] = []
  for (const [index, left] of candidates.entries()) for (const right of candidates.slice(index + 1)) {
    if (structure.relations.some(relation => relation.kind === 'transparent-through' && [relation.fromEntityId, relation.toEntityId].includes(left.entityId) && [relation.fromEntityId, relation.toEntityId].includes(right.entityId))) continue
    let intersectionPixels = 0, x0 = width, y0 = height, x1 = 0, y1 = 0
    for (let pixel = 0; pixel < width * height; pixel++) if (left.pixels[pixel] === 255 && right.pixels[pixel] === 255) {
      intersectionPixels++
      const x = pixel % width, y = Math.floor(pixel / width)
      x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x + 1); y1 = Math.max(y1, y + 1)
    }
    const smallerMaskRatio = intersectionPixels / Math.min(left.foregroundPixels, right.foregroundPixels)
    if (smallerMaskRatio > maximumRatio) conflicts.push({ entityIds: [left.entityId, right.entityId], intersectionPixels, smallerMaskRatio, roi: { x: x0 / width, y: y0 / height, width: (x1 - x0) / width, height: (y1 - y0) / height } })
  }
  return conflicts
}

/** @param source Original pixels. @param pixels Original-size binary candidate. @param width Source width. @param height Source height. @param prompts Current revisable points. @returns Original-color contour and numbered normalized point evidence. */
export async function wallpaperMaskDiagnostic(source: Uint8Array, pixels: Uint8Array, width: number, height: number, prompts: Prompts[number]): Promise<Buffer> {
  const contour = Buffer.alloc(width * height * 4)
  for (let pixel = 0; pixel < width * height; pixel++) {
    if (pixels[pixel] !== 255) continue
    const x = pixel % width, y = Math.floor(pixel / width)
    if (x > 0 && x < width - 1 && y > 0 && y < height - 1 && pixels[pixel - 1] === 255 && pixels[pixel + 1] === 255 && pixels[pixel - width] === 255 && pixels[pixel + width] === 255) continue
    contour.set([0, 198, 255, 255], pixel * 4)
  }
  const font = Math.max(18, Math.round(width / 45)), radius = Math.max(7, Math.round(width / 130))
  const points = (items: Prompts[number]['positive'], prefix: string, color: string) => items.map((point, index) => {
    const x = point.x * (width - 1), y = point.y * (height - 1)
    return `<circle cx="${x}" cy="${y}" r="${radius}" fill="none" stroke="${color}" stroke-width="4"/><text x="${Math.min(width - 9 * font, Math.max(0, x + radius))}" y="${Math.max(font, y - radius)}" fill="white" stroke="black" stroke-width="1" paint-order="stroke" font-size="${font}">${prefix}${index + 1} ${point.x},${point.y}</text>`
  }).join('')
  const svg = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">${points(prompts.positive, 'P', '#00ff70')}${points(prompts.negative, 'N', '#ff3040')}</svg>`)
  return sharp(source).composite([{ input: contour, raw: { width, height, channels: 4 } }, { input: svg }]).png().toBuffer()
}

/** @param candidates Current independent foreground confidences. @param retained Immutable masks not recalculated in this round. @param structure Frozen opaque or source-evidenced transparent relationships. @param width Source width. @param height Source height. @param threshold Frozen foreground confidence. @param tiePrompts Version 2 uses source-seed distance only for equal confidence; omission leaves ties unresolved. @returns Visible-pixel candidates requiring independent semantic review; equal seed distances remain disputed. */
export function wallpaperMaskOwnership(candidates: readonly { entityId: string; confidence: Float32Array }[], retained: readonly { entityId: string; pixels: Uint8Array }[], structure: Structure, width: number, height: number, threshold: number, tiePrompts?: readonly Prompts[number][]) {
  const transparent = (left: string, right: string) => structure.relations.some(relation => relation.kind === 'transparent-through' && [relation.fromEntityId, relation.toEntityId].includes(left) && [relation.fromEntityId, relation.toEntityId].includes(right))
  const seeds = new Map(tiePrompts?.map(prompt => [prompt.entityId, prompt.positive.map(point => ({ x: point.x * (width - 1), y: point.y * (height - 1) }))]))
  const distance = (entityId: string, x: number, y: number) => {
    let nearest = Infinity
    for (const point of seeds.get(entityId)!) nearest = Math.min(nearest, (x - point.x) ** 2 + (y - point.y) ** 2)
    return nearest
  }
  return candidates.map(candidate => {
    const competitors = candidates.filter(other => other !== candidate && !transparent(candidate.entityId, other.entityId)), locked = retained.filter(other => !transparent(candidate.entityId, other.entityId))
    const pixels = new Uint8Array(width * height)
    let left = width, top = height, right = 0, bottom = 0, foregroundPixels = 0
    for (let i = 0; i < pixels.length; i++) {
      const value = candidate.confidence[i]!
      if (value < threshold || locked.some(other => other.pixels[i] === 255)) continue
      const x = i % width, y = Math.floor(i / width)
      if (competitors.some(other => other.confidence[i]! > value || tiePrompts && other.confidence[i] === value && distance(other.entityId, x, y) < distance(candidate.entityId, x, y))) continue
      pixels[i] = 255; foregroundPixels++
      left = Math.min(left, x); top = Math.min(top, y); right = Math.max(right, x + 1); bottom = Math.max(bottom, y + 1)
    }
    return { entityId: candidate.entityId, pixels, foregroundPixels, rect: { x: left / width, y: top / height, width: (right - left) / width, height: (bottom - top) / height } }
  })
}

/** @param correction Verified source-point labels and the model's proposed dispute window. @returns The same point labels with a source window containing all supplied points; model coordinates are never moved. */
export function wallpaperMaskCorrectionBounds(correction: NonNullable<Audit[number]['correction']>) {
  const points = [...correction.positive, ...correction.negative], roi = correction.roi
  const x = Math.min(roi.x, ...points.map(point => point.x)), y = Math.min(roi.y, ...points.map(point => point.y))
  return { ...correction, roi: { x, y, width: Math.max(roi.x + roi.width, ...points.map(point => point.x)) - x, height: Math.max(roi.y + roi.height, ...points.map(point => point.y)) - y } }
}

/** A declared source-frame contact absent from the actual foreground mask. */
export interface WallpaperMaskFrameGap { entityId: string; edge: WallpaperObjectRole['sourceEdges'][number]; gapPixels: number }

/** @param masks Current measured mask extents. @param roles Frozen entity identities and declared source contacts. @param width Source width. @param height Source height. @param tolerance Frozen source-pixel contact tolerance. @returns Disagreements with declared contacts; verify original source pixels before correction, never infer mask enlargement. */
export function wallpaperMaskFrameGaps(masks: readonly { entityId: string; rect: { x: number; y: number; width: number; height: number } }[], roles: readonly WallpaperObjectRole[], width: number, height: number, tolerance: number): WallpaperMaskFrameGap[] {
  return masks.flatMap(mask => roles.find(role => role.entityId === mask.entityId)!.sourceEdges.flatMap(edge => {
    const gapPixels = maskSourceEdgeDistances(mask.rect, width, height)[edge]
    return gapPixels > tolerance ? [{ entityId: mask.entityId, edge, gapPixels }] : []
  }))
}
