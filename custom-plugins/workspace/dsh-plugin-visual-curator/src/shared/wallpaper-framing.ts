/** Source-only framing inspection retains the first observation and every preserved entity requirement. */
import * as z from 'zod'
import { wallpaperAdaptedSourceEdgeSchema, wallpaperRoleObservationOutputSchema, type WallpaperFramingObservation } from './wallpaper.ts'
import { wallpaperSourceFramingMaxDetails, type WallpaperPeripheralFrameAdaptation } from './wallpaper-source-intent.ts'

type Observation = WallpaperFramingObservation
type SourceObject = Observation['objectRoles'][number]
const rect = z.strictObject({ x: z.number().finite().min(0).max(1), y: z.number().finite().min(0).max(1), width: z.number().finite().positive().max(1), height: z.number().finite().positive().max(1) }).refine(value => value.x + value.width <= 1 && value.y + value.height <= 1, 'Coordinates must remain inside the complete original.')
const finding = z.strictObject({ entityId: z.string(), rect, sourceEdges: z.array(z.enum(['left','top','right','bottom'])).max(4), sourceVisibility: z.enum(['visible','occluded','frame-cropped','uncertain','damaged']).describe('Normal foreground occlusion is occluded; a true cut at the original frame is frame-cropped. Keep the original damage classification. Use uncertain when the pixels cannot distinguish the cause.').optional(), layoutFocus: rect.optional(), evidenceImageVersionIds: z.array(z.string()).min(1).max(wallpaperSourceFramingMaxDetails), reason: z.string().trim().min(1).max(1000) })
const peripheralEdge = wallpaperAdaptedSourceEdgeSchema.omit({ entityId: true }).extend({ cropImageVersionId: z.string() })
const retainedEdge = z.strictObject({ edge: peripheralEdge.shape.edge, kind: z.enum(['keep-contact', 'uncertain']) })
const classifiedPeripheralEdge = peripheralEdge.extend({ kind: z.literal('peripheral') })
type EdgeAssessment = z.infer<typeof retainedEdge> | z.infer<typeof classifiedPeripheralEdge>
type Finding = z.infer<typeof finding> & { peripheralEdges?: z.infer<typeof peripheralEdge>[]; frameEdgeAssessments?: EdgeAssessment[] }
type FrameEdge = z.infer<typeof peripheralEdge>['edge']
type Rect = z.infer<typeof rect>
type Crop = { imageVersionId: string; sourceRect?: Rect | undefined }

/** Apply inspected geometry and visibility while retaining original roles, media and preservation requirements.
 * @param observation Saved original facts.
 * @param findings Validated source-only findings for every protected entity.
 * @param peripheralFraming Frozen source-framing policy.
 * @param crops Native views actually included in the inspection.
 * @param contactEvidence New accepted-mask receipts retain measured extents while native crops correct initial visibility and focus.
 * @returns Corrected source observation; no target placement or editing authorization is added.
 */
export function applyWallpaperFramingInspection(observation: Observation, findings: readonly Finding[], peripheralFraming?: WallpaperPeripheralFrameAdaptation, crops: readonly Crop[] = [], contactEvidence?: 'accepted-mask-v1'): Observation {
  const byId = new Map(findings.map(finding => [finding.entityId, finding]))
  const objectRoles = observation.objectRoles.map(object => {
    const correction = byId.get(object.entityId)
    if (!correction) return object
    const visibility = correction.sourceVisibility ?? (contactEvidence && correction.sourceEdges.length ? 'frame-cropped' : undefined)
    const sourceIntent = visibility === undefined ? object.sourceIntent : { ...object.sourceIntent, visibility }
    const measuredRect = contactEvidence ? object.rect : correction.rect
    if ((peripheralFraming === 'verified-v3' || peripheralFraming === 'verified-v4') && correction.layoutFocus && croppedWholeViewCanRefine({ ...object, sourceIntent }, correction, crops, correction.layoutFocus)) {
      const snappedRect = contactEvidence ? measuredRect : snapRectToFrameEdges(measuredRect, correction.sourceEdges)
      return { ...object, rect: snappedRect, sourceEdges: correction.sourceEdges, sourceIntent: { ...sourceIntent, framing: 'partial' as const, layoutFocus: correction.layoutFocus } }
    }
    return { ...object, rect: measuredRect, sourceEdges: correction.sourceEdges, sourceIntent: sourceIntent.framing === 'whole' || sourceIntent.framing === 'uncertain' ? sourceIntent : { ...sourceIntent, ...(correction.layoutFocus ? { layoutFocus: correction.layoutFocus } : {}) } }
  })
  return { ...observation, objectRoles, regions: objectRoles.filter(object => object.role !== 'supporting').map(object => ({ name: object.name, entityId: object.entityId, role: object.role === 'primary' ? 'subject' : 'critical', rect: object.rect, ...(object.safetyClass ? { safetyClass: object.safetyClass } : {}) })) }
}

/** Bind one source-only reread to saved entities and actual crop identities.
 * @param observation Original observation; roles, preservation and relationships cannot change.
 * @param detailIds Actual native crops admitted to this request.
 * @param peripheralFraming Frozen response protocol for inspecting outer nonessential contacts.
 * @param crops Native views and their complete-source coordinates, required to refine an initially whole view.
 * @param requestedEntityIds New-request protected-entity scope; omission retains the complete historical inspection protocol.
 * @param contactEvidence New accepted-mask contact facts allow independently evidenced visibility refinement.
 * @param protocol Require visibility for a fresh submission, or reproduce the exact archived request for receipt lookup. Stored parsing accepts both generations.
 * @returns Complete-source corrections citing native crops. The complete original is already bound to imageVersionId.
 */
export function wallpaperFramingInspectionSchema(observation: Observation, detailIds: readonly string[], peripheralFraming?: WallpaperPeripheralFrameAdaptation, crops: readonly Crop[] = [], requestedEntityIds?: readonly string[], contactEvidence?: 'accepted-mask-v1', protocol: 'stored' | 'fresh' | 'archived' = 'stored') {
  const objects = observation.objectRoles.filter(object => object.role !== 'supporting' && (requestedEntityIds === undefined || requestedEntityIds.includes(object.entityId)))
  // Keep the published crop-only response schema so interrupted inspections can match existing request receipts.
  const evidenceImageVersionIds = z.preprocess(value => Array.isArray(value) && value.length <= wallpaperSourceFramingMaxDetails + 1 ? value.filter(id => id !== observation.imageVersionId) : value,
    z.array(z.enum([...detailIds])).min(1).max(wallpaperSourceFramingMaxDetails))
  const storedFinding = finding.extend({ entityId: z.enum(objects.map(object => object.entityId)), evidenceImageVersionIds })
  const matchingFinding = protocol === 'archived' ? storedFinding.omit({ sourceVisibility: true }) : protocol === 'fresh' ? storedFinding.required({ sourceVisibility: true }) : storedFinding
  const edgeAssessments = z.array(peripheralEdge.extend({ cropImageVersionId: z.enum([...detailIds]) })).max(4)
  const classifiedEdges = z.array(z.discriminatedUnion('kind', [retainedEdge, classifiedPeripheralEdge.extend({ cropImageVersionId: z.enum([...detailIds]) })])).max(4)
  const byContact = peripheralFraming === 'verified-v4'
  const refineWhole = peripheralFraming === 'verified-v3' || byContact
  const findingSchema = byContact ? matchingFinding.extend({ frameEdgeAssessments: classifiedEdges }).superRefine((finding, ctx) => {
    const reported = new Set(finding.frameEdgeAssessments.map(assessment => assessment.edge))
    if (reported.size !== finding.frameEdgeAssessments.length || reported.size !== finding.sourceEdges.length || !finding.sourceEdges.every(edge => reported.has(edge))) {
      ctx.addIssue({ code: 'custom', path: ['frameEdgeAssessments'], message: 'Classify every true source-frame cut exactly once; omit any edge with no cut.' })
    }
    const object = objects.find(object => object.entityId === finding.entityId)
    const verified = new Set(verifiedPeripheralFindings(finding, finding.sourceEdges, crops, finding.layoutFocus).map(row => row.edge))
    for (const [index, assessment] of finding.frameEdgeAssessments.entries()) {
      if (assessment.kind !== 'peripheral') continue
      if (object?.role !== 'primary' || object.safetyClass !== 'general' || object.sourceIntent.visibility !== 'frame-cropped' && !contactEvidence || !verified.has(assessment.edge)) {
        ctx.addIssue({ code: 'custom', path: ['frameEdgeAssessments', index], message: 'Only a nonessential contact of an ordinary primary can be released, with a cited original crop that covers its true edge and the focus span parallel to that edge. Keep the contact or mark it uncertain if the evidence does not support peripheral.' })
      }
    }
  })
    : peripheralFraming ? matchingFinding.extend({ peripheralEdges: peripheralFraming === 'verified-v1' ? edgeAssessments.optional() : edgeAssessments })
    : matchingFinding
  return z.strictObject({
    version: z.literal('wallpaper-source-framing-v1'), imageVersionId: z.literal(observation.imageVersionId), result: z.enum(['confirmed', 'corrected', 'uncertain']), reason: z.string().trim().min(1).max(1000),
    findings: z.array(findingSchema).length(objects.length),
  }).superRefine((value, ctx) => {
    if (new Set(value.findings.map(finding => finding.entityId)).size !== objects.length) ctx.addIssue({ code: 'custom', path: ['findings'], message: requestedEntityIds === undefined ? 'Inspect every original protected entity exactly once.' : 'Inspect every requested protected entity exactly once.' })
    const corrected = applyWallpaperFramingInspection(observation, value.findings, peripheralFraming, crops, contactEvidence)
    for (const [index, finding] of value.findings.entries()) {
      const object = objects.find(object => object.entityId === finding.entityId)
      if (value.result !== 'uncertain' && 'sourceVisibility' in finding && finding.sourceVisibility !== undefined) {
        const visibility = finding.sourceVisibility
        if ((visibility === 'damaged') !== (object?.sourceIntent.visibility === 'damaged')) {
          ctx.addIssue({ code: 'custom', path: ['findings', index, 'sourceVisibility'], message: 'A source-framing inspection cannot add or remove a damage classification.' })
        }
        if ((visibility === 'visible' || visibility === 'occluded') && finding.sourceEdges.length || visibility === 'frame-cropped' && !finding.sourceEdges.length) {
          ctx.addIssue({ code: 'custom', path: ['findings', index, 'sourceVisibility'], message: 'Confirm true original-frame contacts and source visibility together; normal occlusion is not a frame cut.' })
        }
        if (protocol === 'fresh' && requestedEntityIds !== undefined) for (const edge of object?.sourceEdges ?? []) {
          if (finding.sourceEdges.includes(edge) || crops.some(crop => crop.sourceRect && containsFrameEdge(crop.sourceRect, edge) && finding.evidenceImageVersionIds.includes(crop.imageVersionId))) continue
          ctx.addIssue({ code: 'custom', path: ['findings', index, 'evidenceImageVersionIds'], message: `Cite a native crop containing the original ${edge} frame before clearing that contact.` })
        }
      }
      if (requestedEntityIds !== undefined) for (const [evidenceIndex, imageVersionId] of finding.evidenceImageVersionIds.entries()) {
        const crop = crops.find(crop => crop.imageVersionId === imageVersionId)?.sourceRect
        if (!crop || Math.max(crop.x, finding.rect.x) >= Math.min(crop.x + crop.width, finding.rect.x + finding.rect.width)
          || Math.max(crop.y, finding.rect.y) >= Math.min(crop.y + crop.height, finding.rect.y + finding.rect.height)) {
          ctx.addIssue({ code: 'custom', path: ['findings', index, 'evidenceImageVersionIds', evidenceIndex], message: 'Cite an admitted native crop with recorded source coordinates that overlap this measured entity; the complete original identifies the subject but does not replace endpoint evidence.' })
        }
      }
      const focus = finding.layoutFocus
      const isRefined = object?.sourceIntent.framing === 'whole' && corrected.objectRoles.find(row => row.entityId === finding.entityId)?.sourceIntent.framing === 'partial'
      if (refineWhole && value.result !== 'uncertain' && object && !isRefined && croppedWholeViewCanRefine(object, finding, crops, undefined, contactEvidence)) {
        ctx.addIssue({ code: 'custom', path: ['findings',index,'layoutFocus'], message: 'Measure the separate visible core inside the complete entity, between its locally verified cropped outer edges.' })
      } else if (focus && !isRefined && (object?.sourceIntent.framing === 'whole' || object?.sourceIntent.framing === 'uncertain') && (focus.x !== finding.rect.x || focus.y !== finding.rect.y || focus.width !== finding.rect.width || focus.height !== finding.rect.height)) {
        const farEdges = refineWhole && object.role === 'primary' && object.safetyClass === 'general' && (object.sourceIntent.visibility === 'frame-cropped' || contactEvidence)
          ? finding.sourceEdges.filter(edge => !nearFrameEdge(finding.rect, edge))
          : []
        ctx.addIssue({ code: 'custom', path: ['findings',index,'layoutFocus'], message: farEdges.length
          ? `The entity rect must reach the original frame edge (0 or 1) for every declared sourceEdges contact (${farEdges.join(', ')}) before refining a whole view with layoutFocus.`
          : refineWhole ? 'A separate focus requires a partial or close-up view, or native evidence for every cropped peripheral edge of the whole view.' : 'Only an existing partial or close-up view can have a separate layout focus.' })
      }
      if (!finding.layoutFocus && (object?.sourceIntent.framing === 'partial' || object?.sourceIntent.framing === 'close-up') && object.role === 'primary' && object.safetyClass !== 'automobile') ctx.addIssue({ code: 'custom', path: ['findings',index,'layoutFocus'], message: 'Reread the complete meaningful focus of this partial subject.' })
    }
    const checked = wallpaperRoleObservationOutputSchema(undefined, false, true, true, observation.sourceMedium, false, false, peripheralFraming === 'verified-v2' || refineWhole, false, false, observation.focalSubject !== undefined).safeParse(corrected)
    if (!checked.success) for (const issue of checked.error.issues) ctx.addIssue({ code: 'custom', path: ['findings'], message: issue.message })
  })
}

function frameGap(box: Rect, edge: FrameEdge) {
  return { left: box.x, top: box.y, right: 1 - box.x - box.width, bottom: 1 - box.y - box.height }[edge]
}

function containsFrameEdge(box: Rect, edge: FrameEdge): boolean {
  return Math.abs(frameGap(box, edge)) <= 8 * Number.EPSILON
}

function nearFrameEdge(box: Rect, edge: FrameEdge): boolean {
  return frameGap(box, edge) <= 0.02
}

function snapRectToFrameEdges(box: Rect, edges: readonly FrameEdge[]): Rect {
  let left = box.x, top = box.y, right = box.x + box.width, bottom = box.y + box.height
  for (const edge of edges) {
    if (!nearFrameEdge(box, edge)) continue
    if (edge === 'left') left = 0
    else if (edge === 'top') top = 0
    else if (edge === 'right') right = 1
    else bottom = 1
  }
  return { x: left, y: top, width: right - left, height: bottom - top }
}

function verifiedPeripheralFindings(finding: Finding, sourceEdges: readonly FrameEdge[], crops: readonly Crop[], focus?: Rect) {
  const peripheral = finding.frameEdgeAssessments ? finding.frameEdgeAssessments.filter(assessment => assessment.kind === 'peripheral') : finding.peripheralEdges ?? []
  return peripheral.filter(({ edge, detail, cropImageVersionId }) => {
    if (detail === 'portrait-shoulder-edge' && edge !== 'left' && edge !== 'right') return false
    if (!sourceEdges.includes(edge) || !finding.evidenceImageVersionIds.includes(cropImageVersionId)) return false
    const crop = crops.find(view => view.imageVersionId === cropImageVersionId)?.sourceRect
    if (!crop || !containsFrameEdge(crop, edge)) return false
    if (!focus) return true
    if (frameGap(focus, edge) <= 0) return false
    return edge === 'left' || edge === 'right'
      ? crop.y <= focus.y && crop.y + crop.height >= focus.y + focus.height
      : crop.x <= focus.x && crop.x + crop.width >= focus.x + focus.width
  })
}

function croppedWholeViewCanRefine(object: SourceObject, finding: Finding, crops: readonly Crop[], focus?: Rect, contactEvidence?: 'accepted-mask-v1') {
  if (object.role !== 'primary' || object.safetyClass !== 'general' || object.sourceIntent.framing !== 'whole' || object.sourceIntent.visibility !== 'frame-cropped' && !contactEvidence || !finding.sourceEdges.length) return false
  const verified = new Set(verifiedPeripheralFindings(finding, finding.sourceEdges, crops, focus).map(({ edge }) => edge))
  return finding.sourceEdges.every(edge => nearFrameEdge(finding.rect, edge) && verified.has(edge))
}

/** @param crops Actual native views of the original source. @returns Source coordinates and original frame edges contained by each view. */
export function wallpaperFramingCropCoverage(crops: readonly Crop[]) {
  return crops.flatMap(({ imageVersionId, sourceRect }) => sourceRect ? [{
    imageVersionId, sourceRect, frameEdges: (['left', 'top', 'right', 'bottom'] as const).filter(edge => containsFrameEdge(sourceRect, edge)),
  }] : [])
}

/** Identify outer framing contacts that have local pixel evidence and leave the meaningful core untouched.
 * @param observation Source geometry after the inspection reread.
 * @param findings Committed source-only findings.
 * @param crops Native details and their complete-source rectangles from the admitted request.
 * @returns Only cited peripheral contacts a layout can release without changing core preservation or adding anatomy.
 */
export function wallpaperVerifiedPeripheralEdges(observation: Observation, findings: readonly Finding[], crops: readonly Crop[]) {
  return observation.objectRoles.flatMap(object => {
    const focus = object.sourceIntent.layoutFocus
    if (object.role !== 'primary' || object.safetyClass !== 'general' || object.sourceIntent.visibility !== 'frame-cropped' || !focus) return []
    const finding = findings.find(row => row.entityId === object.entityId)
    return finding ? verifiedPeripheralFindings(finding, object.sourceEdges, crops, focus).map(({ edge, detail }) => ({ entityId: object.entityId, edge, detail })) : []
  })
}

/** @param observation Fresh or saved source observation. @param source Full original dimensions. @param marginPixels Maximum unreported gap worth a source detail check. @returns Unreported edges near an already frame-cropped close-up. */
export function wallpaperUnverifiedFramingEdges(observation: Observation, source: { width: number; height: number }, marginPixels: number) {
  return observation.objectRoles.flatMap(object => {
    if (object.role !== 'primary' || object.sourceIntent.framing !== 'close-up' || object.sourceIntent.visibility !== 'frame-cropped') return []
    const { x, y, width, height } = object.rect
    const gaps = { left: x * source.width, right: (1 - x - width) * source.width, top: y * source.height, bottom: (1 - y - height) * source.height }
    return (['left', 'right', 'top', 'bottom'] as const).filter(edge => !object.sourceEdges.includes(edge) && gaps[edge] <= marginPixels)
      .map(edge => ({ entityId: object.entityId, edge, rect: object.rect }))
  })
}

/** Inspect half of each cropped entity adjoining its original frame, keeping the whole image as context.
 * @param observation Saved source entities and meaningful focus boxes. @param suspectEdges Additional nearby edges requiring verification first.
 * @returns Bounded local crops in complete-original coordinates, without fabricated pixels.
 */
export function wallpaperFramingDetailRects(observation: Observation, suspectEdges: ReturnType<typeof wallpaperUnverifiedFramingEdges> = []) {
  const objects = observation.objectRoles.filter(object => object.role !== 'supporting')
  const cuts = [...suspectEdges, ...objects.flatMap(object => object.sourceEdges.map(edge => ({ entityId: object.entityId, edge, rect: object.rect })))]
  const parallelMargin = 0.05
  const edges = cuts.map(({ rect: box, edge }) => {
    if (edge === 'left' || edge === 'right') {
      const y = Math.max(0, box.y - parallelMargin), bottom = Math.min(1, box.y + box.height + parallelMargin)
      return edge === 'left'
        ? { x: 0, y, width: box.x + box.width / 2, height: bottom - y }
        : { x: box.x + box.width / 2, y, width: 1 - (box.x + box.width / 2), height: bottom - y }
    }
    const x = Math.max(0, box.x - parallelMargin), right = Math.min(1, box.x + box.width + parallelMargin)
    return edge === 'top'
      ? { x, y: 0, width: right - x, height: box.y + box.height / 2 }
      : { x, y: box.y + box.height / 2, width: right - x, height: 1 - (box.y + box.height / 2) }
  })
  return [...edges, ...objects.map(object => object.sourceIntent?.layoutFocus ?? object.rect)].filter(box => box.width < 1 || box.height < 1)
}
