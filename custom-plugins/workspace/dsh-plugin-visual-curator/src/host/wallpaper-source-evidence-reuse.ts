/** Reuse proofs retain original source rows and require complete coverage of the newly discarded strip. */
import { isDeepStrictEqual } from 'node:util'
import type { WallpaperItem, WallpaperObjectRole, WallpaperPlan, WallpaperSourceEdgeEvidenceReuse, WallpaperSourceEdgeEvidenceReuseProof } from '../shared/wallpaper.ts'
import type { applyWallpaperSourceEdges } from './wallpaper-source-edges.ts'

type Evidence = NonNullable<Parameters<typeof applyWallpaperSourceEdges>[2]>
type Target = NonNullable<WallpaperItem['attempts'][number]['pendingSourceEdges']>[number]
type Outline = Pick<WallpaperPlan, 'imageVersionId' | 'objectRoles'>
type FramingEndpointReuse = {
  version: 'framing-endpoints-v1'; sourceImageVersionId: string; sourceDigest: string; entityId: string
  edge: Target['edge']; coordinate: number; sourceRequestId: string; cropImageVersionId: string
  measurementIndex: number; framingEvidenceImageVersionIds: string[]
}

/** One original request's validated bindings and real response rows, kept in their original order. */
export interface WallpaperSourceEdgeEvidenceSource {
  sourceRequestId: string
  bindings: readonly Evidence['bindings'][number][]
  measurements: Evidence['measurements']
}

/** An admitted side retains its conservative bound, immutable source identity and the unchanged model row. */
export interface WallpaperConfirmedSourceSide {
  readonly sourceImageVersionId: string
  readonly sourceDigest: string
  readonly object: WallpaperObjectRole
  readonly edge: Target['edge']
  readonly outlineCoordinate: number
  readonly sourceRequestId: string
  readonly binding: Evidence['bindings'][number]
  readonly measurement: Exclude<Evidence['measurements'][number], { status: 'unknown' }>
  readonly measurementIndex: number
}

const sideCoordinate = (rect: WallpaperObjectRole['rect'], edge: Target['edge']) => edge === 'left' ? rect.x : edge === 'top' ? rect.y : edge === 'right' ? rect.x + rect.width : rect.y + rect.height

/** Collect source-frame contacts already confirmed as `keep-contact` by a native framing inspection so the subsequent outline pass never re-measures and contradicts those verified cuts.
 * @param objectRoles Current observation roles after applying framing inspection.
 * @param findings Native framing inspection findings carrying per-edge assessments.
 * @returns Set of `${entityId}:${edge}` keys confirmed as `keep-contact`.
 */
export function wallpaperFramingConfirmedKeepContacts(
  objectRoles: WallpaperPlan['objectRoles'],
  findings: readonly { entityId: string; frameEdgeAssessments?: readonly { edge: Target['edge']; kind: 'keep-contact' | 'peripheral-adapt' }[] | undefined }[],
): Set<string> {
  const confirmed = new Set<string>()
  if (!objectRoles?.length) return confirmed
  for (const finding of findings) {
    const object = objectRoles.find(candidate => candidate.entityId === finding.entityId)
    if (!object) continue
    for (const assessment of finding.frameEdgeAssessments ?? []) {
      if (assessment.kind === 'keep-contact' && object.sourceEdges.includes(assessment.edge)) {
        confirmed.add(`${finding.entityId}:${assessment.edge}`)
      }
    }
  }
  return confirmed
}

/**
 * @param current Source observation corrected by a successful native framing inspection.
 * @param prior Measured source facts before that inspection; unresolved semantics do not invalidate measured pixels.
 * @param sourceDigest Current immutable source identity.
 * @param targets Requested outline sides after risk admission.
 * @param findings Successful framing findings with their admitted native crop citations.
 * @param crops Actual full-source coordinates of those cited crops.
 * @returns Exact, fully covered endpoints with unchanged entity identity and preservation, linked to both real receipts.
 */
export function wallpaperFramingReusableSourceEndpoints(current: Outline, prior: { plan: Outline; sourceDigest: string; sources: readonly WallpaperSourceEdgeEvidenceSource[] }, sourceDigest: string, targets: readonly Target[], findings: readonly { entityId: string; evidenceImageVersionIds: readonly string[] }[], crops: readonly { imageVersionId: string; sourceRect?: WallpaperObjectRole['rect'] | undefined }[]): FramingEndpointReuse[] {
  if (current.imageVersionId !== prior.plan.imageVersionId || sourceDigest !== prior.sourceDigest) return []
  const reused: FramingEndpointReuse[] = []
  for (const target of targets) {
    const object = current.objectRoles?.find(object => object.entityId === target.entityId)
    const before = prior.plan.objectRoles?.find(object => object.entityId === target.entityId)
    if (!object?.sourceIntent || !before?.sourceIntent || object.sourceIntent.visibility === 'uncertain' || object.sourceIntent.visibility === 'damaged') continue
    const { rect: _rect, sourceEdges: _edges, sourceIntent: _intent, ...identity } = object
    const { rect: _priorRect, sourceEdges: _priorEdges, sourceIntent: _priorIntent, ...priorIdentity } = before
    const { framing: _framing, visibility: _visibility, layoutFocus: _focus, ...preservation } = object.sourceIntent
    const { framing: _priorFraming, visibility: _priorVisibility, layoutFocus: _priorFocus, ...priorPreservation } = before.sourceIntent
    if (!isDeepStrictEqual(identity, priorIdentity) || !isDeepStrictEqual(preservation, priorPreservation)) continue
    const coordinate = sideCoordinate(object.rect, target.edge), horizontal = target.edge === 'left' || target.edge === 'right'
    const covers = (rect: WallpaperObjectRole['rect']) => horizontal
      ? rect.x <= coordinate && rect.x + rect.width >= coordinate && rect.y <= object.rect.y && rect.y + rect.height >= object.rect.y + object.rect.height
      : rect.y <= coordinate && rect.y + rect.height >= coordinate && rect.x <= object.rect.x && rect.x + rect.width >= object.rect.x + object.rect.width
    const finding = findings.find(finding => finding.entityId === object.entityId)
    const citations = crops.filter(crop => finding?.evidenceImageVersionIds.includes(crop.imageVersionId) && crop.sourceRect && covers(crop.sourceRect)).map(crop => crop.imageVersionId)
    if (!citations.length) continue
    const receipts = prior.sources.flatMap(source => source.bindings.flatMap((binding, measurementIndex) => {
      const row = source.measurements[measurementIndex]
      return binding.entityId === object.entityId && binding.edge === target.edge && row ? [{ source, binding, measurementIndex, row }] : []
    }))
    if (receipts.some(receipt => receipt.row.status === 'unknown')) continue
    const measured = receipts.flatMap(({ source, binding, measurementIndex, row }) => {
      if (row.status !== 'measured') return []
      const position = (horizontal ? binding.rect.x : binding.rect.y) + row.coordinate * (horizontal ? binding.rect.width : binding.rect.height)
      return [{ source, binding, measurementIndex, position, coordinate: row.coordinate }]
    })
    if (!measured.length || measured.some(row => Math.abs(row.position - coordinate) > 8 * Number.EPSILON)) continue
    const matched = measured.find(row => covers(row.binding.rect) && !(row.coordinate === 0 && row.position > 0 || row.coordinate === 1 && row.position < 1))
    if (!matched) continue
    reused.push({ version: 'framing-endpoints-v1', sourceImageVersionId: current.imageVersionId, sourceDigest, entityId: object.entityId, edge: target.edge, coordinate,
      sourceRequestId: matched.source.sourceRequestId, cropImageVersionId: matched.binding.cropImageVersionId, measurementIndex: matched.measurementIndex, framingEvidenceImageVersionIds: citations })
  }
  return reused
}

/**
 * @param current Source identities whose comparison bounds are being calibrated; provisional rectangles may differ.
 * @param sourceDigest Digest of the unchanged source pixels.
 * @param sides Previously admitted source-only measurements.
 * @returns Exact endpoints whose crop covers the entity's parallel span; clear strips and conservative bounds are excluded.
 */
export function wallpaperReusableSourceEndpoints(current: Outline, sourceDigest: string, sides: readonly WallpaperConfirmedSourceSide[]): { entityId: string; edge: Target['edge']; coordinate: number; sourceRequestId: string; fullStrip: boolean }[] {
  const eps = 1e-6
  const deduped = new Map<string, { entityId: string; edge: Target['edge']; coordinate: number; sourceRequestId: string; fullStrip: boolean }>()
  for (const side of sides) {
    const object = current.objectRoles?.find(object => object.entityId === side.object.entityId)
    if (!object || object.role === 'supporting' || side.sourceImageVersionId !== current.imageVersionId || side.sourceDigest !== sourceDigest
      || !isDeepStrictEqual({ ...side.object, rect: object.rect }, object) || side.measurement.status !== 'measured') continue
    const horizontal = side.edge === 'left' || side.edge === 'right', rect = side.binding.rect
    const fullStrip = horizontal ? rect.y === 0 && rect.height === 1 : rect.x === 0 && rect.width === 1
    if (!fullStrip) {
      const parallelStart = horizontal ? rect.y : rect.x, parallelEnd = parallelStart + (horizontal ? rect.height : rect.width)
      // Validate coverage against the planning-confirmed entity span so an erroneous review estimate cannot discard verified crops.
      const entityStart = horizontal ? side.object.rect.y : side.object.rect.x
      const entityEnd = horizontal ? side.object.rect.y + side.object.rect.height : side.object.rect.x + side.object.rect.width
      if (parallelStart > entityStart + eps || parallelEnd < entityEnd - eps) continue
    }
    const coordinate = (horizontal ? rect.x : rect.y) + side.measurement.coordinate * (horizontal ? rect.width : rect.height)
    if (Math.abs(coordinate - side.outlineCoordinate) > Number.EPSILON) continue
    deduped.set(`${object.entityId}:${side.edge}`, { entityId: object.entityId, edge: side.edge, coordinate, sourceRequestId: side.sourceRequestId, fullStrip })
  }
  return [...deduped.values()]
}

/**
 * Filter planning-reusable endpoints during review source-calibration so neither a prop-bloated nor an
 * over-shrunk planning edge can blindly overwrite a disagreeing visible-body measurement observed during review,
 * and so an explicit review `unknown` still triggers tight calibration unless planning measured full strips.
 * @param endpoints Candidate endpoints previously confirmed during planning.
 * @param reviewMeasurements Fresh review source-measurement boxes (only measured, non-copied entities).
 * @param unknownEntityIds Entities whose review `sourceMeasurements` reported `unknown` (not measured).
 * @param maxDelta Maximum bidirectional discrepancy still eligible for direct reuse; larger disagreements are re-measured natively.
 * @returns Endpoints that remain consistent with the review observation and can be reused without re-measuring.
 */
export function wallpaperCalibrationReusableEndpoints(endpoints: readonly { entityId: string; edge: Target['edge']; coordinate: number; sourceRequestId: string; fullStrip?: boolean }[], reviewMeasurements: readonly { entityId: string; rect: WallpaperObjectRole['rect'] }[], unknownEntityIds: ReadonlySet<string> = new Set(), maxDelta = 0.04) {
  const byEntity = new Map(reviewMeasurements.map(row => [row.entityId, row.rect]))
  return endpoints.filter(endpoint => {
    if (unknownEntityIds.has(endpoint.entityId) && endpoint.fullStrip === false) return false
    const measured = byEntity.get(endpoint.entityId)
    if (!measured) return true
    const reviewCoord = sideCoordinate(measured, endpoint.edge)
    return Math.abs(reviewCoord - endpoint.coordinate) <= maxDelta
  })
}

/**
 * @param plan Source entities after all requested evidence has been accepted; retained bounds may be farther out than a measured endpoint.
 * @param sourceDigest Digest of the immutable original pixels.
 * @param sources Actual request bindings and rows, without any derived reuse results.
 * @returns Deeply copied, frozen side records; unknown, crop-truncated or contradictory rows grant no proof.
 */
export function wallpaperConfirmedSourceSides(plan: Outline, sourceDigest: string, sources: readonly WallpaperSourceEdgeEvidenceSource[]): WallpaperConfirmedSourceSide[] {
  const sides: WallpaperConfirmedSourceSide[] = []
  for (const source of sources) for (const [measurementIndex, binding] of source.bindings.entries()) {
    const row = source.measurements[measurementIndex]
    if (!row || row.status === 'unknown' || row.edge !== binding.edge || row.cropImageVersionId !== binding.cropImageVersionId || 'entityId' in row && row.entityId !== binding.entityId) continue
    const object = plan.objectRoles?.find(object => object.entityId === binding.entityId)
    if (!object || object.name !== binding.name || object.sourceIntent?.framing === 'uncertain' || object.sourceIntent?.visibility === 'uncertain' || object.sourceIntent?.visibility === 'damaged') continue
    const horizontal = binding.edge === 'left' || binding.edge === 'right', leading = binding.edge === 'left' || binding.edge === 'top'
    const start = horizontal ? binding.rect.x : binding.rect.y, span = horizontal ? binding.rect.width : binding.rect.height, end = start + span
    const outlineCoordinate = sideCoordinate(object.rect, binding.edge)
    if (row.status === 'measured') {
      const measured = start + row.coordinate * span
      if (leading ? row.coordinate === 0 && start > 0 || measured < outlineCoordinate - Number.EPSILON : row.coordinate === 1 && end < 1 || measured > outlineCoordinate + Number.EPSILON) continue
    } else if (binding.cropBoundary === undefined || binding.cropBoundary < start || binding.cropBoundary > end
      || (leading ? binding.cropBoundary > outlineCoordinate : binding.cropBoundary < outlineCoordinate)) continue
    const snapshot = structuredClone(object)
    Object.freeze(snapshot.rect); Object.freeze(snapshot.sourceEdges)
    if (snapshot.sourceIntent) {
      Object.freeze(snapshot.sourceIntent.preserve); Object.freeze(snapshot.sourceIntent.relationships)
      if (snapshot.sourceIntent.layoutFocus) Object.freeze(snapshot.sourceIntent.layoutFocus)
      if (snapshot.sourceIntent.visibleAccessoryExtent) Object.freeze(snapshot.sourceIntent.visibleAccessoryExtent)
      Object.freeze(snapshot.sourceIntent)
    }
    Object.freeze(snapshot)
    const savedBinding = structuredClone(binding)
    Object.freeze(savedBinding.rect); Object.freeze(savedBinding)
    sides.push(Object.freeze({ sourceImageVersionId: plan.imageVersionId, sourceDigest, object: snapshot, edge: binding.edge,
      outlineCoordinate, sourceRequestId: source.sourceRequestId, binding: savedBinding, measurement: Object.freeze(structuredClone(row)), measurementIndex }))
  }
  return sides
}

/**
 * @param current Current immutable source identities and conservative bounds.
 * @param sourceDigest Digest of the current original pixels.
 * @param sides Previously accepted individual sides, including their original rows and frozen roles.
 * @param targets New discarded-strip requests; an unrequested source endpoint cannot be inferred from another side.
 * @returns Auditable V2 proofs only when the unchanged side and original crop cover the complete discarded strip.
 */
export function wallpaperReusableSourceSideEvidence(current: Outline, sourceDigest: string, sides: readonly WallpaperConfirmedSourceSide[], targets: readonly Target[]): Pick<WallpaperSourceEdgeEvidenceReuse, 'sourceRequestId' | 'proof'>[] {
  const reused: Pick<WallpaperSourceEdgeEvidenceReuse, 'sourceRequestId' | 'proof'>[] = []
  for (const target of targets) {
    const cropBoundary = target.cropBoundary
    if (cropBoundary === undefined || cropBoundary < 0 || cropBoundary > 1) continue
    const object = current.objectRoles?.find(object => object.entityId === target.entityId)
    if (!object || object.name !== target.name) continue
    const horizontal = target.edge === 'left' || target.edge === 'right', leading = target.edge === 'left' || target.edge === 'top'
    const outlineCoordinate = sideCoordinate(object.rect, target.edge)
    if (leading ? cropBoundary >= outlineCoordinate - Number.EPSILON : cropBoundary <= outlineCoordinate + Number.EPSILON) continue
    for (const side of sides) {
      if (side.sourceImageVersionId !== current.imageVersionId || side.sourceDigest !== sourceDigest || side.edge !== target.edge
        || side.object.entityId !== object.entityId || side.object.name !== object.name || side.object.role !== object.role || side.object.safetyClass !== object.safetyClass
        || !isDeepStrictEqual(side.object.sourceIntent, object.sourceIntent) || !isDeepStrictEqual(side.object.sourceEdges, object.sourceEdges)
        || Math.abs(side.outlineCoordinate - outlineCoordinate) > Number.EPSILON) continue
      const { rect } = side.binding, row = side.measurement
      const start = horizontal ? rect.x : rect.y, end = start + (horizontal ? rect.width : rect.height)
      if (!(horizontal ? rect.y === 0 && rect.height === 1 : rect.x === 0 && rect.width === 1)
        || (leading ? start !== 0 || end < cropBoundary : end !== 1 || start > cropBoundary)) continue
      if (row.status === 'clear' && (side.binding.cropBoundary === undefined || (leading ? cropBoundary > side.binding.cropBoundary : cropBoundary < side.binding.cropBoundary))) continue
      const proof: WallpaperSourceEdgeEvidenceReuseProof = {
        version: 'confirmed-sides-v2', sourceImageVersionId: current.imageVersionId, sourceDigest, entityId: object.entityId, name: object.name, role: object.role,
        edge: target.edge, cropBoundary, outlineCoordinate, outlineRect: side.object.rect, cropImageVersionId: side.binding.cropImageVersionId,
        sourceRect: rect, basis: row.status, measurementIndex: side.measurementIndex,
        ...(row.status === 'measured' ? { measuredCoordinate: row.coordinate } : { clearedBoundary: side.binding.cropBoundary }),
      }
      reused.push({ sourceRequestId: side.sourceRequestId, proof })
      break
    }
  }
  return reused
}

/**
 * @param current Current source entities, before the newly requested strip check.
 * @param confirmedOutline Previously admitted complete four-sided outline of the same immutable source; provisional or unresolved outlines must not be passed.
 * @param sources Original measured and corroborating request evidence, without synthesized rows.
 * @param targets New discarded-strip requests; targets without cropBoundary cannot reuse evidence.
 * @returns One auditable proof per reusable target, linked to its original request. No model measurement is produced.
 */
export function wallpaperReusableSourceEdgeEvidence(current: Outline, confirmedOutline: Outline, sources: readonly WallpaperSourceEdgeEvidenceSource[], targets: readonly Target[]): Pick<WallpaperSourceEdgeEvidenceReuse, 'sourceRequestId' | 'proof'>[] {
  if (current.imageVersionId !== confirmedOutline.imageVersionId) return []
  const reusable: Pick<WallpaperSourceEdgeEvidenceReuse, 'sourceRequestId' | 'proof'>[] = []
  for (const target of targets) {
    const cropBoundary = target.cropBoundary
    if (cropBoundary === undefined || cropBoundary < 0 || cropBoundary > 1) continue
    const object = current.objectRoles?.find(row => row.entityId === target.entityId)
    const confirmed = confirmedOutline.objectRoles?.find(row => row.entityId === target.entityId)
    if (!object || !confirmed || object.role !== confirmed.role || object.name !== confirmed.name || object.safetyClass !== confirmed.safetyClass
      || object.name !== target.name || object.rect.x !== confirmed.rect.x || object.rect.y !== confirmed.rect.y
      || object.rect.width !== confirmed.rect.width || object.rect.height !== confirmed.rect.height) continue
    if (object.sourceIntent?.framing !== confirmed.sourceIntent?.framing || object.sourceIntent?.visibility !== confirmed.sourceIntent?.visibility
      || object.sourceIntent?.framing === 'uncertain' || object.sourceIntent?.visibility === 'uncertain' || object.sourceIntent?.visibility === 'damaged'
      || object.sourceEdges.join(',') !== confirmed.sourceEdges.join(',')) continue
    const horizontal = target.edge === 'left' || target.edge === 'right'
    const leading = target.edge === 'left' || target.edge === 'top'
    const outlineCoordinate = target.edge === 'left' ? confirmed.rect.x : target.edge === 'top' ? confirmed.rect.y
      : target.edge === 'right' ? confirmed.rect.x + confirmed.rect.width : confirmed.rect.y + confirmed.rect.height
    if (leading ? cropBoundary >= outlineCoordinate - Number.EPSILON : cropBoundary <= outlineCoordinate + Number.EPSILON) continue
    let found = false
    for (const source of sources) {
      for (const [measurementIndex, binding] of source.bindings.entries()) {
        const row = source.measurements[measurementIndex]
        if (binding.entityId !== target.entityId || binding.edge !== target.edge || !row || row.status === 'unknown'
          || row.edge !== binding.edge || row.cropImageVersionId !== binding.cropImageVersionId || 'entityId' in row && row.entityId !== binding.entityId) continue
        const sourceRect = binding.rect
        const start = horizontal ? sourceRect.x : sourceRect.y, end = start + (horizontal ? sourceRect.width : sourceRect.height)
        const fullParallel = horizontal ? sourceRect.y === 0 && sourceRect.height === 1 : sourceRect.x === 0 && sourceRect.width === 1
        if (!fullParallel || (leading ? start !== 0 || end < cropBoundary : end !== 1 || start > cropBoundary)) continue
        if (row.status === 'measured') {
          const measured = start + row.coordinate * (end - start)
          if (Math.abs(measured - outlineCoordinate) > Number.EPSILON) continue
        } else {
          const cleared = binding.cropBoundary
          if (cleared === undefined || (leading ? cleared > outlineCoordinate || cropBoundary > cleared || end < cleared
            : cleared < outlineCoordinate || cropBoundary < cleared || start > cleared)) continue
        }
        const proof: WallpaperSourceEdgeEvidenceReuseProof = {
          version: 'confirmed-outline-v1', sourceImageVersionId: current.imageVersionId, entityId: object.entityId, name: object.name, role: object.role,
          edge: target.edge, cropBoundary, outlineCoordinate, outlineRect: confirmed.rect, cropImageVersionId: binding.cropImageVersionId, sourceRect,
          basis: row.status, measurementIndex,
          ...(row.status === 'measured' ? { measuredCoordinate: row.coordinate } : { clearedBoundary: binding.cropBoundary }),
        }
        reusable.push({ sourceRequestId: source.sourceRequestId, proof })
        found = true
        break
      }
      if (found) break
    }
  }
  return reusable
}
