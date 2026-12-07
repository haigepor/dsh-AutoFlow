/** The local-mask overview records semantic identity and prompt pixels; Host owns placement and measured extents. */
import * as z from 'zod'
import { isDeepStrictEqual } from 'node:util'
import { isSourceSegmentationV3Like, sourceSegmentationPromptsSchema, sourceStructureSchema, sourceStructureV2Schema, sourceStructureEvidenceSchema, type SourceSegmentationVersion } from '../shared/segmentation.ts'
import { wallpaperObjectRoleSchema, wallpaperObservationPlanSchema, wallpaperObjectFrameEdges, wallpaperSourceFocusRequired, validateWallpaperRoleObservation, type WallpaperObjectRole, type wallpaperPlanningObservation } from '../shared/wallpaper.ts'
import { wallpaperSourceIntentSchema, wallpaperSourceMediumSchema } from '../shared/wallpaper-source-intent.ts'
import { formatLayoutFocusContainmentError, layoutFocusOverflows, type SourceDimensions } from '../shared/wallpaper-validation-diagnostics.ts'

/** @param imageVersionId Immutable original identity. @param prior Frozen roles on an explicit replan. @param version Active source segmentation generation. @param structure Frozen part ownership on repair/replan. @param sourceGeometry Optional source pixel dimensions for pixel-scale geometric diagnostics. @returns Compact still-life identification, with existing source-role safety validation. */
export function wallpaperSegmentationPlanSchema(imageVersionId: string, prior?: readonly WallpaperObjectRole[], version: SourceSegmentationVersion = 'mediapipe-interactive-v1', structure?: z.infer<typeof sourceStructureEvidenceSchema>, sourceGeometry?: SourceDimensions) {
  const base = z.strictObject({
    imageVersionId: z.literal(imageVersionId), sourceType: z.enum(['still-life', 'unsupported']), mode: z.enum(['single', 'group', 'uncertain']),
    sourceMedium: wallpaperSourceMediumSchema, subject: z.string().min(1).max(400),
    objectRoles: z.array(wallpaperObjectRoleSchema.extend({ evidence: z.string().min(1).max(400), sourceIntent: wallpaperSourceIntentSchema.describe('Use layoutFocus only for partial or close-up framing, never for whole or uncertain. Keep source facts independent of target composition.') })).max(12),
    focalSubject: wallpaperObservationPlanSchema.shape.focalSubject.unwrap().describe('entityIds must equal the complete set of declared primary IDs, excluding critical-part and supporting IDs.'),
    truncations: z.array(z.string().min(1).max(400)).max(4), uncertainties: z.array(z.string().min(1).max(400)).max(4),
    backgroundBrief: wallpaperObservationPlanSchema.shape.backgroundBrief.unwrap(), editPrompt: z.string().min(1).max(1200),
    segmentationPrompts: z.array(sourceSegmentationPromptsSchema.element).max(12).describe('Exactly one point set per declared primary or critical-part entityId. Exclude supporting and undeclared IDs; do not repeat IDs or change entity roles to match the point sets.'),
  })
  const schema: z.ZodType<z.infer<typeof base> & { sourceStructure?: z.infer<typeof sourceStructureEvidenceSchema> }> = isSourceSegmentationV3Like(version) ? base.extend({ sourceStructure: sourceStructureV2Schema.extend({ parts: z.array(sourceStructureV2Schema.shape.parts.element).max(96) }) }) : version === 'mediapipe-interactive-v2' ? base.extend({ sourceStructure: sourceStructureSchema.extend({ parts: z.array(sourceStructureSchema.shape.parts.element).max(96) }) }) : base
  return schema.superRefine((value: z.infer<typeof base> & { sourceStructure?: z.infer<typeof sourceStructureEvidenceSchema> }, validation) => {
    validateWallpaperRoleObservation(wallpaperSegmentationObservation(value), validation, true)
    const roles = value.objectRoles.filter(object => object.role !== 'supporting'), ids = roles.map(object => object.entityId)
    const primaryIds = value.objectRoles.filter(object => object.role === 'primary').map(object => object.entityId)
    if (value.sourceType === 'unsupported') {
      if (value.mode !== 'uncertain') validation.addIssue({ code: 'custom', path: ['mode'], message: 'Unsupported sources must remain uncertain.' })
      return
    }
    if (!primaryIds.length || new Set(value.focalSubject.entityIds).size !== primaryIds.length || value.focalSubject.entityIds.some(id => !primaryIds.includes(id))) validation.addIssue({ code: 'custom', path: ['focalSubject'], message: 'Select exactly the declared primary members of one still-life focus.' })
    const promptIds = value.segmentationPrompts.map(prompt => prompt.entityId)
    const missing = ids.filter(id => !promptIds.includes(id))
    const extra = [...new Set(promptIds.filter(id => !ids.includes(id)))]
    const duplicate = [...new Set(promptIds.filter((id, index) => promptIds.indexOf(id) !== index))]
    if (missing.length || extra.length || duplicate.length) validation.addIssue({ code: 'custom', path: ['segmentationPrompts'], message: `Bind exactly one interior/exclusion point set to each primary and critical-part ID. Missing IDs: ${JSON.stringify(missing)}; Extra IDs: ${JSON.stringify(extra)}; Duplicate IDs: ${JSON.stringify(duplicate)}. Add missing sets, remove extra sets and keep one set per repeated ID. Supporting and undeclared IDs are excluded. Preserve declared IDs, roles and full connected structures.` })
    for (const [index, object] of value.objectRoles.entries()) {
      if (object.role === 'primary' && object.safetyClass !== 'general') validation.addIssue({ code: 'custom', path: ['objectRoles', index, 'safetyClass'], message: 'The local-mask experiment supports general still-life subjects only.' })
      if (wallpaperSourceFocusRequired(object) && !object.sourceIntent.layoutFocus) validation.addIssue({ code: 'custom', path: ['objectRoles', index, 'sourceIntent', 'layoutFocus'], message: 'A cropped primary still needs its visible layout focus.' })
      if (object.sourceIntent.layoutFocus && layoutFocusOverflows(object.rect, object.sourceIntent.layoutFocus, sourceGeometry).length > 0) validation.addIssue({ code: 'custom', path: ['objectRoles', index, 'sourceIntent', 'layoutFocus'], message: formatLayoutFocusContainmentError(object.entityId, object.rect, object.sourceIntent.layoutFocus, sourceGeometry) })
      const frozen = prior?.find(row => row.entityId === object.entityId)
      if (prior && (!frozen || frozen.role !== object.role || frozen.safetyClass !== object.safetyClass || !isDeepStrictEqual(frozen.sourceIntent, object.sourceIntent))) validation.addIssue({ code: 'custom', path: ['objectRoles', index], message: 'Retain the frozen source identity, role, category and visible intent.' })
    }
    if (value.sourceStructure) {
      const graph = value.sourceStructure
      if (structure && !isDeepStrictEqual(graph, structure)) validation.addIssue({ code: 'custom', path: ['sourceStructure'], message: 'Retain the frozen part ownership and relationships; mask correction cannot redefine entities.' })
      const allIds = value.objectRoles.map(object => object.entityId)
      if (new Set(graph.parts.map(part => part.partId)).size !== graph.parts.length || graph.parts.some(part => !allIds.includes(part.entityId))) validation.addIssue({ code: 'custom', path: ['sourceStructure', 'parts'], message: 'Parts need unique IDs and an existing owning entity.' })
      for (const id of ids) {
        const parts = graph.parts.filter(part => part.entityId === id), prompt = value.segmentationPrompts.find(prompt => prompt.entityId === id)
        if (!parts.length || graph.version === 'entity-structure-v1' && parts.length > 8) validation.addIssue({ code: 'custom', path: ['sourceStructure', 'parts'], message: 'Each protected entity needs one to eight visible integral parts.' })
        if (prompt && graph.version === 'entity-structure-v1' && graph.parts.filter(part => part.entityId === id).some(part => !prompt.positive.some(point => point.x === part.seed.x && point.y === part.seed.y) || prompt.negative.some(point => point.x === part.seed.x && point.y === part.seed.y))) validation.addIssue({ code: 'custom', path: ['segmentationPrompts'], message: 'Each visible part seed must be a positive point for its owner, never an exclusion point.' })
      }
      const relations = graph.relations.map(relation => `${relation.fromEntityId}:${relation.kind}:${relation.toEntityId}`)
      if (new Set(relations).size !== relations.length || graph.relations.some(relation => relation.fromEntityId === relation.toEntityId || !allIds.includes(relation.fromEntityId) || !allIds.includes(relation.toEntityId))) validation.addIssue({ code: 'custom', path: ['sourceStructure', 'relations'], message: 'Relationships must be unique and link distinct declared entities.' })
      for (const object of value.objectRoles.filter(object => object.role === 'critical-part')) {
        const owner = graph.relations.filter(relation => relation.fromEntityId === object.entityId && relation.kind === 'required-by')
        if (owner.length !== 1 || !primaryIds.includes(owner[0]?.toEntityId ?? '')) validation.addIssue({ code: 'custom', path: ['sourceStructure', 'relations'], message: 'An independent critical object must identify exactly one primary that requires it.' })
      }
    }
    if (prior && prior.length !== value.objectRoles.length) validation.addIssue({ code: 'custom', path: ['objectRoles'], message: 'Retain all frozen source entities.' })
  })
}

type Overview = { imageVersionId: string; sourceType: 'still-life' | 'unsupported'; mode: 'single' | 'group' | 'uncertain'; sourceMedium: z.infer<typeof wallpaperSourceMediumSchema>; subject: string; objectRoles: z.infer<typeof wallpaperObjectRoleSchema>[];
  focalSubject: z.infer<ReturnType<typeof wallpaperObservationPlanSchema.shape.focalSubject.unwrap>>; truncations: string[]; uncertainties: string[];
  backgroundBrief: z.infer<ReturnType<typeof wallpaperObservationPlanSchema.shape.backgroundBrief.unwrap>>; editPrompt: string }

/** @param value Validated still-life identity facts, before any measured mask is applied. @returns Existing planning fields with source regions derived once from those entities; no placement is inferred. */
export function wallpaperSegmentationObservation(value: Overview): Parameters<typeof wallpaperPlanningObservation>[0] {
  const objectRoles = value.objectRoles.map(object => ({ ...object, sourceEdges: [...new Set([...wallpaperObjectFrameEdges(object.rect), ...(object.sourceIntent?.visibility === 'frame-cropped' ? object.sourceEdges : [])])] }))
  return { version: 1, imageVersionId: value.imageVersionId, mode: value.sourceType === 'unsupported' ? 'uncertain' : value.mode,
    sourceMedium: value.sourceMedium, subject: value.subject, evidence: value.focalSubject.reason, reason: value.focalSubject.reason,
    focalSubject: value.focalSubject, objectRoles, regions: objectRoles.filter(object => object.role !== 'supporting').map(object => ({ entityId: object.entityId, name: object.name, role: object.role === 'primary' ? 'subject' : 'critical', rect: object.rect, ...(object.safetyClass ? { safetyClass: object.safetyClass } : {}) })),
    priorities: [], anchors: [], truncations: value.truncations, uncertainties: value.uncertainties,
    actionPartIds: objectRoles.filter(object => object.role === 'critical-part').map(object => object.entityId),
    backgroundBrief: value.backgroundBrief, editPrompt: value.editPrompt }
}
