/** Source-frame early stops require a pixel-confirmed contact, independent of estimated inner geometry. */
import type { wallpaperFramingInspectionSchema } from '../shared/wallpaper-framing.ts'
import { wallpaperUsesLocalSourceExtrema } from '../shared/wallpaper-policy.ts'
import type { WallpaperFramingDiagnostics, WallpaperFramingObservation, WallpaperSettings } from '../shared/wallpaper.ts'

type FrameEdge = WallpaperFramingDiagnostics['edges'][number]
type Finding = ReturnType<typeof wallpaperFramingInspectionSchema>['_output']['findings'][number] & {
  frameEdgeAssessments?: readonly { edge: FrameEdge; kind: 'keep-contact' | 'uncertain' | 'peripheral' }[]
}

/** Identify a direct contradiction between retaining an inspected frame contact and the same entity's safe edge.
 * @param diagnostics Placement failure; scale-dependent and rounding failures require the remaining outline inspection.
 * @param observation Source facts after applying the framing inspection.
 * @param findings Validated findings from a confirmed or corrected framing inspection; uncertain results remain with the caller.
 * @param adaptedEdges Contacts already released by the saved peripheral-framing policy.
 * @param settings Actual fit settings; only local-extrema fitting makes a partial primary's safe bounds independent of its inner focus.
 * @param nativeCrops Actual cited source views; preserve-only findings without assessments must cover the frame edge and the complete parallel entity span.
 * @returns Whether a confirmed contact alone establishes the conflict without relying on other estimated coordinates.
 */
export function wallpaperConfirmedFrameConflict(diagnostics: WallpaperFramingDiagnostics, observation: WallpaperFramingObservation, findings: readonly Finding[], adaptedEdges?: readonly { entityId: string; edge: FrameEdge }[], settings?: WallpaperSettings, nativeCrops?: readonly { imageVersionId: string; sourceRect?: WallpaperFramingObservation['objectRoles'][number]['rect'] | undefined }[]): boolean {
  return diagnostics.limits.some(limit => {
    if (limit.kind !== 'offset' || limit.lower.edge !== limit.upper.edge) return false
    const frame = limit.lower.kind === 'frame' ? limit.lower : limit.upper.kind === 'frame' ? limit.upper : undefined
    const safe = limit.lower.kind === 'safe' ? limit.lower : limit.upper.kind === 'safe' ? limit.upper : undefined
    if (!frame || !safe || !safe.name) return false
    const [object, ...duplicates] = observation.objectRoles.filter(object => object.role !== 'supporting' && object.name === safe.name)
    if (!object || duplicates.length || frame.name && frame.name !== object.name || !object.sourceEdges.includes(safe.edge)) return false
    // A partial primary's safe constraint can use an estimated inner focus instead of its confirmed outer contact.
    if (object.role === 'primary' && object.safetyClass !== 'automobile' && (object.sourceIntent.framing === 'partial' || object.sourceIntent.framing === 'close-up') && !wallpaperUsesLocalSourceExtrema(settings?.sourceIntentPolicy)) return false
    if (adaptedEdges?.some(row => row.entityId === object.entityId && row.edge === safe.edge)) return false
    return findings.some(finding => {
      if (finding.entityId !== object.entityId || !finding.sourceEdges.includes(safe.edge)) return false
      if (finding.frameEdgeAssessments !== undefined) return finding.frameEdgeAssessments.some(assessment => assessment.edge === safe.edge && assessment.kind === 'keep-contact')
      if (settings?.repairPolicy?.mode !== 'preserve') return false
      return finding.evidenceImageVersionIds.some(imageVersionId => {
        const crop = nativeCrops?.find(view => view.imageVersionId === imageVersionId)?.sourceRect
        if (!crop) return false
        const gap = { left: crop.x, top: crop.y, right: 1 - crop.x - crop.width, bottom: 1 - crop.y - crop.height }[safe.edge]
        if (Math.abs(gap) > 8 * Number.EPSILON) return false
        return safe.edge === 'left' || safe.edge === 'right'
          ? crop.y <= finding.rect.y && crop.y + crop.height >= finding.rect.y + finding.rect.height
          : crop.x <= finding.rect.x && crop.x + crop.width >= finding.rect.x + finding.rect.width
      })
    })
  })
}
