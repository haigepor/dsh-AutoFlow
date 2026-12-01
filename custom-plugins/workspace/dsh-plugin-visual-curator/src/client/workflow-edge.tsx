/** @jsxRuntime classic */
/** @jsx React.createElement */
/** Edge geometry updates independently of the native animation timeline. */
import { BaseEdge, getBezierPath, MarkerType, type Edge, type EdgeProps, type Node } from '@xyflow/react'
import { workflowPhaseKeys, type WorkflowPhase } from './workflow-node-state.ts'
import { FLOW_ARROW_LIMIT, workflowArrowFrames, workflowArrowLayout } from './workflow-arrow-layout.ts'
import { workflowReturnCorridor, workflowReturnPath, type WorkflowReturnCorridor } from './workflow-return-layout.ts'
import type { imageWorkflowRework } from './workflow-image-branches.ts'
import type { WorkbenchText } from './workbench-locale.ts'

/** Status follows the destination; the canvas epoch restores motion after viewport culling. */
export type WorkflowEdge = Edge<{ phase: WorkflowPhase; rework?: boolean; reworkStage?: 'rendering' | 'reviewing' | 'passed'; flowing?: boolean; motionEpoch?: number; trunkRatio?: number | undefined; returnCorridor?: WorkflowReturnCorridor; color?: string }, 'workflow'>

/**
 * @param id Edge identity.
 * @param flow Review and production cards and the visible cards they may pass.
 * @param state Work and verdict for the displayed rework revision.
 * @param revision Displayed attempt revision.
 * @param t Workbench labels.
 * @returns Historical review-to-production return with motion only during production.
 */
export function workflowReworkEdge(id: string, flow: { source: Node; target: Node; nodes: readonly Node[] }, state: NonNullable<ReturnType<typeof imageWorkflowRework>>, revision: number, t: WorkbenchText) {
  const { stage, phase } = state
  const bounds = (node: Node) => ({
    ...node.position,
    width: node.measured?.width ?? (typeof node.style?.width === 'number' ? node.style.width : 380),
    height: node.measured?.height ?? 260,
  })
  const corridor = workflowReturnCorridor(bounds(flow.source), bounds(flow.target), flow.nodes.map(bounds))
  const color = stage === 'passed' ? 'var(--dsw-alias-state-success-primary)'
    : phase === 'failed' || stage === 'rendering' && phase === 'running' ? 'var(--dsw-alias-state-error-primary)'
    : phase === 'paused' || phase === 'cancelled' || phase === 'queued' ? 'var(--dsw-alias-label-secondary)'
    : 'var(--dsw-alias-state-warn-primary)'
  const status = stage === 'passed' ? t('wallpaperPassed')
    : stage === 'rendering' && phase === 'attention' ? t('directCropReworkStopped')
    : stage === 'reviewing' ? `${t('wallpaperStageReview')} · ${t(workflowPhaseKeys[phase])}`
    : t(workflowPhaseKeys[phase])
  const label = `${t('directCropRework')} v${revision} · ${status}`
  return { id, source: flow.source.id, target: flow.target.id, type: 'workflow', label, ariaLabel: label,
    markerEnd: { type: MarkerType.ArrowClosed, color, width: 14, height: 14 },
    data: { phase, rework: true, reworkStage: stage, flowing: stage === 'rendering' && state.flowing, returnCorridor: corridor, color },
  } satisfies WorkflowEdge
}

/** @param React Shared runtime. @returns Stable edges with continuous native SVG flow. */
export function createWorkflowEdge(React: typeof import('react')) {
  return React.memo(function WorkflowWire({ id, sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition, markerEnd, data, label }: EdgeProps<WorkflowEdge>) {
    const corridor = data?.returnCorridor
    const [path, labelX, labelY] = corridor
      ? workflowReturnPath({ x: sourceX, y: sourceY }, { x: targetX, y: targetY }, corridor)
      : getBezierPath({ sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition, curvature: 0.3 })
    const phase = data?.phase ?? 'idle', flowing = data?.flowing ?? phase === 'running', enabled = flowing || phase === 'paused'
    const sideLabel = corridor && corridor.side !== 'top', labelOffset = corridor?.side === 'left' ? -8 : 8
    const root = React.useRef<SVGGElement>(null), glint = React.useRef<SVGPathElement>(null), animation = React.useRef<Animation | null>(null), arrows = React.useRef<Animation[]>([])
    const [accents] = React.useState(() => Array.from({ length: FLOW_ARROW_LIMIT }, () => React.createRef<SVGGElement>()))
    const arrowPath = React.useRef(''), arrowDuration = React.useRef(1), flowDuration = React.useRef(900), spacing = React.useRef(144)
    const running = React.useRef(flowing), playback = React.useRef<(() => void) | null>(null)
    running.current = flowing
    React.useLayoutEffect(() => {
      if (!enabled || !glint.current || accents.some(ref => !ref.current)) return
      const element = glint.current, preference = window.matchMedia('(prefers-reduced-motion: reduce)')
      const duration = Number(getComputedStyle(element).getPropertyValue('--vc-workflow-flow-duration')) || 900
      spacing.current = Number(getComputedStyle(element).getPropertyValue('--vc-workflow-arrow-spacing')) || 144
      flowDuration.current = duration
      const motion = animation.current ?? element.animate([{ strokeDashoffset: '0' }, { strokeDashoffset: '-40' }], { duration, iterations: Infinity, easing: 'linear' })
      if (!animation.current) motion.currentTime = Math.max(0, performance.now() - (data?.motionEpoch ?? performance.now()))
      animation.current = motion
      if (!arrows.current.length) {
        const layout = workflowArrowLayout(element.getTotalLength(), spacing.current, duration)
        arrowDuration.current = layout.duration
        root.current?.setAttribute('data-arrow-count', String(layout.count))
        arrows.current = accents.map((ref, index) => {
          const travelling = ref.current!.animate(workflowArrowFrames(layout, index), { duration: layout.duration, iterations: Infinity, easing: 'linear' })
          travelling.currentTime = Number(motion.currentTime ?? 0) % layout.duration
          return travelling
        })
        arrowPath.current = path
      }
      const travelling = arrows.current, decorations = accents.map(ref => ref.current!)
      const update = () => {
        const active = running.current && !preference.matches && !document.hidden
        if (active) { motion.play(); for (const arrow of travelling) arrow.play() } else { motion.pause(); for (const arrow of travelling) arrow.pause() }
        element.style.visibility = active ? 'visible' : 'hidden'
        for (const decoration of decorations) decoration.style.visibility = active ? 'visible' : 'hidden'
      }
      playback.current = update; update()
      preference.addEventListener('change', update); document.addEventListener('visibilitychange', update)
      return () => { motion.pause(); for (const arrow of travelling) arrow.pause(); playback.current = null; element.style.visibility = 'hidden'; for (const decoration of decorations) decoration.style.visibility = 'hidden'; preference.removeEventListener('change', update); document.removeEventListener('visibilitychange', update) }
    }, [enabled])
    React.useLayoutEffect(() => () => { animation.current?.cancel(); for (const arrow of arrows.current) arrow.cancel(); animation.current = null; arrows.current = [] }, [])
    React.useLayoutEffect(() => { playback.current?.() }, [flowing])
    React.useLayoutEffect(() => {
      if (!arrows.current.length || !glint.current || arrowPath.current === path) return
      const elapsed = Number(arrows.current[0]!.currentTime ?? 0) % arrowDuration.current
      const layout = workflowArrowLayout(glint.current.getTotalLength(), spacing.current, flowDuration.current)
      arrowDuration.current = layout.duration
      root.current?.setAttribute('data-arrow-count', String(layout.count))
      arrows.current.forEach((arrow, index) => {
        (arrow.effect as KeyframeEffect).setKeyframes(workflowArrowFrames(layout, index))
        arrow.effect!.updateTiming({ duration: layout.duration }); arrow.currentTime = elapsed
      })
      arrowPath.current = path
    }, [path, enabled])
    return <g ref={root} className="vc-workflow-wire" data-phase={phase} data-flowing={flowing || undefined} data-rework={data?.rework || undefined} data-rework-stage={data?.reworkStage} style={data?.color ? { '--vc-rework-color': data.color } as import('react').CSSProperties : undefined}>
      <BaseEdge id={id} path={path} {...(markerEnd ? { markerEnd } : {})} interactionWidth={16} className="vc-workflow-wire-path" />
      <path ref={glint} d={path} className="vc-workflow-glint" aria-hidden="true" />
      {accents.map((ref, index) => <g key={index} ref={ref} className="vc-workflow-flow-accent" style={{ offsetPath: `path('${path}')`, offsetRotate: 'auto', offsetAnchor: '0px 0px', offsetPosition: '0px 0px' }} aria-hidden="true"><path className="vc-workflow-arrow-underlay" d="M -11 0 H 0 M -4 -3 L 0 0 L -4 3" /><path d="M -11 0 H 0 M -4 -3 L 0 0 L -4 3" /></g>)}
      {label && <text className="vc-workflow-wire-label" x={sideLabel ? labelX + labelOffset : labelX} y={sideLabel ? labelY : labelY - 8} dominantBaseline={sideLabel ? 'middle' : undefined} textAnchor={sideLabel ? corridor.side === 'left' ? 'end' : 'start' : 'middle'}>{label}</text>}
    </g>
  })
}
