/** Unknown supporting visibility still blocks generation; observed cuts can receive background continuation. */
import { wallpaperObjectFrameEdges, type WallpaperObjectRole, type WallpaperPlan, type WallpaperSettings } from '../shared/wallpaper.ts'
import { wallpaperGenerativeRepair } from '../shared/wallpaper-policy.ts'

/** One visible interior source cut that cannot yet authorize a generated continuation. */
export interface WallpaperSupportingStructureFinding {
  entityId: string
  name: string
  edge: WallpaperObjectRole['sourceEdges'][number]
  reason: 'completion-not-authorized' | 'source-evidence-unconfirmed'
}

const nonHumanFigurePattern = /玩偶|公仔|手办|毛绒|雕像|雕塑|塑像|假人|模特|\b(?:doll|plush|figurine|statue|mannequin)\b/iu
const humanSupportingPattern = /成人|人物|人像|躯干|身体|半身|上身|手臂|肩膀|胸|背影|女孩|男孩|儿童|孩子|幼童|婴儿|女人|男人|女性|男性|母亲|父亲|妈妈|爸爸|老人|行人|路人|\b(?:person|people|human|adult|woman|man|child|boy|girl|baby|parent|mother|father|torso|body|shoulder|chest|arm|head|figure)\b/iu

function isHumanSupportingEntity(object: Pick<WallpaperObjectRole, 'entityId' | 'name' | 'evidence'>): boolean {
  const text = `${object.entityId} ${object.name} ${object.evidence}`
  return !nonHumanFigurePattern.test(text) && humanSupportingPattern.test(text)
}

/**
 * @param plan Frozen source roles and the saved whole-source placement; absent roles produce no findings.
 * @param source Oriented original dimensions used by the production renderer.
 * @param settings Frozen output and edit authorization; tasks without supportingContinuation retain their historical behavior.
 * @returns Interior cuts lacking edit authorization or visibility evidence; coarse rectangles do not override V2 whole-source crop observations.
 */
export function wallpaperSupportingStructureHold(plan: Pick<WallpaperPlan, 'objectRoles' | 'placement'>, source: { width: number; height: number }, settings: WallpaperSettings): WallpaperSupportingStructureFinding[] {
  const policy = settings.processing?.supportingContinuation
  if (!policy) return []
  const width = Math.max(1, Math.round(source.width * plan.placement.scale)), height = Math.max(1, Math.round(source.height * plan.placement.scale))
  const positions = { left: plan.placement.left, top: plan.placement.top, right: plan.placement.left + width, bottom: plan.placement.top + height }
  const completionAuthorized = settings.sourceFrameRepair?.enabled && (policy === 'interior-structure-v2' || wallpaperGenerativeRepair(settings))
  const findings: WallpaperSupportingStructureFinding[] = []
  for (const object of plan.objectRoles ?? []) {
    const intent = object.sourceIntent
    if (object.role !== 'supporting' || !intent || intent.visibility !== 'frame-cropped' && intent.visibility !== 'uncertain') continue
    const observedEdges = wallpaperObjectFrameEdges(object.rect)
    const humanTopCut = isHumanSupportingEntity(object)
    for (const edge of object.sourceEdges) {
      const horizontal = edge === 'left' || edge === 'right'
      const position = positions[edge]
      if (position <= 0 || position >= (horizontal ? settings.width : settings.height)) continue
      const parallelStart = horizontal ? plan.placement.top + object.rect.y * height : plan.placement.left + object.rect.x * width
      const parallelEnd = horizontal ? plan.placement.top + (object.rect.y + object.rect.height) * height : plan.placement.left + (object.rect.x + object.rect.width) * width
      if (parallelEnd <= 0 || parallelStart >= (horizontal ? settings.height : settings.width)) continue
      const reason = !completionAuthorized || humanTopCut && edge === 'top' ? 'completion-not-authorized'
        : intent.visibility === 'uncertain' || policy === 'interior-structure-v1' && (intent.framing === 'uncertain' || !observedEdges.includes(edge)) ? 'source-evidence-unconfirmed' : undefined
      if (reason) findings.push({ entityId: object.entityId, name: object.name, edge, reason })
    }
  }
  return findings
}
