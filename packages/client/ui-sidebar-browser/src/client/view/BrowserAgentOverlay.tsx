/** Borderless continuous-glide cursor and unified frosted-glass status capsule for Agent browser actions. */
import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { DesktopBrowserAgentActionEvent, DesktopBrowserAgentActionKind } from '../../types.ts'
import css from './BrowserAgentOverlay.module.css'

/** Props consumed by the Sidebar Browser agent action overlay. */
export interface BrowserAgentOverlayProps {
  /** Latest lease-scoped agent telemetry cue, or undefined when idle. */
  readonly action: DesktopBrowserAgentActionEvent | undefined
  /** Whether the hosted webview/frame is actively loading a document. */
  readonly pageLoading?: boolean | undefined
  /** Localized copy resolver for the `sidebarBrowser` namespace. */
  readonly t: PropsLocale<'sidebarBrowser'>['t']
}

const EXIT_FADE_MS = 220

function sanitizeTargetLabel(raw: string | undefined): string | undefined {
  if (raw === undefined) return undefined
  const trimmed = raw.replace(/\s+/g, ' ').trim()
  if (trimmed.length === 0) return undefined
  // Suppress raw @eN refs, raw CSS selectors, and bare debug durations like "1500ms".
  if (/^@e\d+$/i.test(trimmed)) return undefined
  if (/^\d+\s*ms$/i.test(trimmed) || /^network\s+idle$/i.test(trimmed)) return undefined
  if (/^[#.[][\w\-.:[\]="'\s>+~()]+$/.test(trimmed)) return undefined
  return trimmed.length > 36 ? `${trimmed.slice(0, 35)}…` : trimmed
}

function actionLabel(
  kind: DesktopBrowserAgentActionKind,
  action: DesktopBrowserAgentActionEvent,
  elapsedSec: number,
  t: PropsLocale<'sidebarBrowser'>['t'],
): string {
  const target = kind === 'press' ? action.label?.trim() : sanitizeTargetLabel(action.label)
  switch (kind) {
    case 'click':
      return target ? t('agent.clickingTarget', { target }) : t('agent.clicking')
    case 'double-click':
      return target ? t('agent.doubleClickingTarget', { target }) : t('agent.doubleClicking')
    case 'hover':
      return target ? t('agent.hoveringTarget', { target }) : t('agent.hovering')
    case 'fill':
      return target ? t('agent.typingTarget', { target }) : t('agent.typing')
    case 'drag':
      return t('agent.dragging')
    case 'scroll':
      return action.direction === 'up' || action.direction === 'top' ? t('agent.scrollingUp') : t('agent.scrollingDown')
    case 'press':
      return target ? t('agent.pressingKey', { key: target }) : t('agent.operating')
    case 'loading':
      return elapsedSec >= 2 ? t('agent.loadingSeconds', { seconds: String(elapsedSec) }) : t('agent.loading')
    case 'navigate':
      return t('agent.navigating')
    case 'snapshot':
      return t('agent.inspecting')
    case 'thinking':
      return elapsedSec >= 2 ? t('agent.thinkingSeconds', { seconds: String(elapsedSec) }) : t('agent.thinking')
    case 'wait':
      return target
        ? t('agent.waitingTarget', { target })
        : elapsedSec >= 2 ? t('agent.waitingSeconds', { seconds: String(elapsedSec) }) : t('agent.waiting')
    case 'paused':
      return t('agent.paused')
    default:
      return t('agent.operating')
  }
}

function PointerGlyph(): ReactNode {
  return (
    <svg className={css.tipGlyph} viewBox="-3 -3 40 40" aria-hidden="true">
      <path
        fill="#101521"
        stroke="#ffffff"
        strokeWidth="3.2"
        paintOrder="stroke"
        d="M1.833 4.652Q0 0 4.652 1.833L27.883 10.984Q33 13 27.945 15.167L21.941 17.739Q19 19 17.739 21.941L15.167 27.945Q13 33 10.984 27.883Z"
      />
    </svg>
  )
}

function PillIndicator({ kind }: { readonly kind: DesktopBrowserAgentActionKind }): ReactNode {
  if (kind === 'paused') {
    return (
      <span className={css.dotGrid} aria-hidden="true" data-agent-dots="paused">
        <span className={[css.dot, css.dotPaused].join(' ')} />
        <span className={[css.dot, css.dotPaused].join(' ')} />
        <span className={[css.dot, css.dotPaused].join(' ')} />
        <span className={[css.dot, css.dotPaused].join(' ')} />
      </span>
    )
  }
  if (kind === 'loading' || kind === 'navigate') {
    return (
      <span className={css.spinner} aria-hidden="true" data-agent-indicator="spinner">
        <svg className={css.spinnerSvg} viewBox="0 0 16 16" fill="none">
          <circle cx="8" cy="8" r="5.5" stroke="currentColor" strokeOpacity="0.18" strokeWidth="1.75" />
          <path d="M13.5 8A5.5 5.5 0 0 0 8 2.5" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" />
        </svg>
      </span>
    )
  }
  if (kind === 'thinking' || kind === 'wait' || kind === 'snapshot') {
    return (
      <span className={css.dotGrid} aria-hidden="true" data-agent-dots="active">
        <span className={css.dot} />
        <span className={[css.dot, css.dot2].join(' ')} />
        <span className={[css.dot, css.dot3].join(' ')} />
        <span className={[css.dot, css.dot4].join(' ')} />
      </span>
    )
  }
  return <span className={css.actionBeacon} aria-hidden="true" data-agent-indicator="beacon" />
}

function StatusPill({
  kind,
  label,
}: {
  readonly kind: DesktopBrowserAgentActionKind
  readonly label: string
}): ReactNode {
  const shimmer = kind === 'thinking' || kind === 'wait' || kind === 'snapshot'
  return (
    <span className={[css.floatingPill, kind === 'paused' ? css.floatingPillPaused : ''].join(' ')}>
      <PillIndicator kind={kind} />
      <span className={[css.pillText, shimmer ? css.pillTextShimmer : ''].join(' ')}>{label}</span>
    </span>
  )
}

interface CursorClusterProps {
  readonly action: DesktopBrowserAgentActionEvent
  readonly effectiveKind: DesktopBrowserAgentActionKind
  readonly label: string
}

function CursorCluster({ action, effectiveKind, label }: CursorClusterProps): ReactNode {
  const width = Math.max(1, action.viewport?.width ?? 1000)
  const height = Math.max(1, action.viewport?.height ?? 800)
  const hasExplicitPoint = action.x !== undefined && action.y !== undefined
  const x = action.x ?? Math.round(width * 0.5)
  const y = action.y ?? 14
  const toX = action.toX ?? x
  const toY = action.toY ?? y
  const drag = effectiveKind === 'drag' && (toX !== x || toY !== y)
  const clicks = effectiveKind === 'double-click' ? 2 : (effectiveKind === 'click' || effectiveKind === 'fill' || drag) ? 1 : 0
  const resting = !hasExplicitPoint
    || effectiveKind === 'wait'
    || effectiveKind === 'snapshot'
    || effectiveKind === 'navigate'
    || effectiveKind === 'loading'
    || effectiveKind === 'thinking'
    || effectiveKind === 'paused'
    || effectiveKind === 'scroll'
    || effectiveKind === 'press'
  const travelMs = resting ? 140 : Math.max(80, action.travelMs ?? 180)
  const dragMs = Math.max(120, action.dragMs ?? 240)
  const [dragSettled, setDragSettled] = useState(false)

  useEffect(() => {
    setDragSettled(false)
    if (!drag) return
    const timer = window.setTimeout(() => { setDragSettled(true) }, Math.min(travelMs, 180) + 60)
    return () => { window.clearTimeout(timer) }
  }, [drag, action.sequence, travelMs])

  if (!hasExplicitPoint) {
    return (
      <div className={css.topDock} data-agent-cursor={effectiveKind} data-pill-dock="top">
        <StatusPill kind={effectiveKind} label={label} />
      </div>
    )
  }

  const targetX = drag && dragSettled ? toX : x
  const targetY = drag && dragSettled ? toY : y
  const glideMs = drag && dragSettled ? dragMs : travelMs
  const toPct = (dx: number, dy: number): string => `translate(${String((dx / width) * 100)}%, ${String((dy / height) * 100)}%)`

  const trackStyle = {
    '--at': toPct(targetX, targetY),
    '--glide': `${String(glideMs)}ms`,
    '--press': `${String(Math.min(travelMs, 180))}ms`,
    '--hold': `${String(drag ? 80 : 60)}ms`,
  } as CSSProperties

  const rippleStyle = {
    '--ripple-at': toPct(x, y),
    '--press': `${String(Math.min(travelMs, 180))}ms`,
  } as CSSProperties

  // Pixel-aware side flipping prevents right-edge clipping on narrow sidebar panes.
  const anchorX = drag ? toX : x
  const anchorY = drag ? toY : y
  const rightRoom = width - anchorX
  const leftRoom = anchorX
  const flipLeft = rightRoom < 252 ? leftRoom > rightRoom : (anchorX / width) > 0.62
  const nearTop = (anchorY / height) < 0.08
  const nearBottom = (anchorY / height) > 0.82
  const anchorClass = flipLeft
    ? (nearTop ? [css.cueAnchor, css.cueAnchorLeftDown].join(' ') : nearBottom ? [css.cueAnchor, css.cueAnchorLeftUp].join(' ') : [css.cueAnchor, css.cueAnchorLeft].join(' '))
    : (nearTop ? [css.cueAnchor, css.cueAnchorDown].join(' ') : nearBottom ? [css.cueAnchor, css.cueAnchorUp].join(' ') : css.cueAnchor)
  const showPointer = effectiveKind !== 'paused'

  return (
    <div className={css.motion} data-agent-cursor={effectiveKind}>
      {drag && (
        <svg className={css.trace} viewBox={`0 0 ${String(width)} ${String(height)}`} preserveAspectRatio="none">
          <line x1={x} y1={y} x2={toX} y2={toY} vectorEffect="non-scaling-stroke" />
          <circle className={css.traceEnd} cx={toX} cy={toY} r="4.5" vectorEffect="non-scaling-stroke" />
        </svg>
      )}
      {clicks > 0 && (
        <div key={`rip-${String(action.sequence)}`} className={css.rippleLayer} style={rippleStyle}>
          <span className={css.ripple} />
          {clicks > 1 && <span className={[css.ripple, css.rippleSecond].join(' ')} />}
        </div>
      )}
      <div className={css.cursorTrack} style={trackStyle}>
        {showPointer && <span className={css.spotlight} />}
        {showPointer && (
          <span
            key={clicks > 0 ? `press-${String(action.sequence)}` : 'tip-steady'}
            className={css.tip}
            data-pressed={clicks > 0 || undefined}
            data-double={clicks > 1 || undefined}
          >
            <PointerGlyph />
          </span>
        )}
        <div className={anchorClass} data-pill-side={flipLeft ? 'left' : 'right'}>
          <StatusPill kind={effectiveKind} label={label} />
        </div>
      </div>
    </div>
  )
}

/**
 * Render borderless continuous-glide cursor, unified frosted-glass status capsule, and target highlight.
 * @param props - Latest lease-scoped action telemetry, page loading state, and localized copy.
 * @returns Overlay elements while the Agent is active or fading out, or null when idle.
 */
export function BrowserAgentOverlay({ action, pageLoading, t }: BrowserAgentOverlayProps): ReactNode {
  const active = action !== undefined && action.kind !== 'idle' && action.kind !== 'takeover' ? action : undefined
  const [retained, setRetained] = useState<DesktopBrowserAgentActionEvent | undefined>(active)
  const [leaving, setLeaving] = useState(false)
  const [elapsedSec, setElapsedSec] = useState(0)
  const seenLoadingSeq = useRef<number | undefined>(undefined)
  const timerBaseline = useRef<{ readonly key: string; readonly startedAt: number }>({ key: '', startedAt: 0 })

  useEffect(() => {
    if (active !== undefined) {
      setRetained(active)
      setLeaving(false)
      return
    }
    if (retained === undefined) return
    setLeaving(true)
    const timer = window.setTimeout(() => {
      setRetained(undefined)
      setLeaving(false)
    }, EXIT_FADE_MS)
    return () => { window.clearTimeout(timer) }
  }, [active, retained])

  const shown = active ?? retained
  if (shown?.kind === 'loading' && pageLoading === true) {
    seenLoadingSeq.current = shown.sequence
  }
  const loadingFinishedAfterStart = shown?.kind === 'loading'
    && pageLoading === false
    && seenLoadingSeq.current === shown.sequence

  const effectiveKind: DesktopBrowserAgentActionKind | undefined = shown === undefined
    ? undefined
    : shown.kind === 'paused'
      ? 'paused'
      : loadingFinishedAfterStart
        ? 'thinking'
        : pageLoading === true && (shown.kind === 'navigate' || shown.kind === 'loading' || shown.kind === 'thinking')
          ? 'loading'
          : shown.kind

  const timedKind = effectiveKind === 'thinking' || effectiveKind === 'loading' || effectiveKind === 'wait'
  const timerKey = shown === undefined || effectiveKind === undefined ? '' : `${String(shown.sequence)}:${effectiveKind}`
  if (timerKey !== timerBaseline.current.key && shown !== undefined && effectiveKind !== undefined) {
    const baseline = shown.kind === effectiveKind ? shown.startedAt : Date.now()
    timerBaseline.current = { key: timerKey, startedAt: baseline }
  }
  const effectiveStartedAt = timerBaseline.current.startedAt

  useEffect(() => {
    if (!timedKind || timerKey.length === 0) {
      setElapsedSec(0)
      return
    }
    const sync = (): void => { setElapsedSec(Math.max(0, Math.floor((Date.now() - effectiveStartedAt) / 1000))) }
    sync()
    const interval = window.setInterval(sync, 1000)
    return () => { window.clearInterval(interval) }
  }, [timedKind, timerKey, effectiveStartedAt])

  if (shown === undefined || effectiveKind === undefined) return null

  const label = actionLabel(effectiveKind, shown, elapsedSec, t)
  const showProgress = effectiveKind === 'loading' || (pageLoading === true && effectiveKind !== 'paused')
  const rect = effectiveKind === 'paused' ? undefined : shown.rect
  const vpW = Math.max(1, shown.viewport?.width ?? 1)
  const vpH = Math.max(1, shown.viewport?.height ?? 1)
  const highlightStyle: CSSProperties | undefined = rect !== undefined && rect.width > 0 && rect.height > 0
    ? {
      left: `${String((rect.x / vpW) * 100)}%`,
      top: `${String((rect.y / vpH) * 100)}%`,
      width: `${String((rect.width / vpW) * 100)}%`,
      height: `${String((rect.height / vpH) * 100)}%`,
    }
    : undefined
  const highlightClass = effectiveKind === 'hover'
    ? [css.highlight, css.highlightHover].join(' ')
    : effectiveKind === 'fill'
      ? [css.highlight, css.highlightFill].join(' ')
      : css.highlight

  const auraClass = effectiveKind === 'paused'
    ? [css.ambientAura, css.ambientAuraPaused].join(' ')
    : effectiveKind === 'thinking' || effectiveKind === 'wait' || effectiveKind === 'snapshot'
      ? [css.ambientAura, css.ambientAuraThinking].join(' ')
      : css.ambientAura

  return (
    <div
      className={css.overlay}
      data-agent-browser-overlay={effectiveKind}
      data-leaving={leaving ? 'true' : undefined}
    >
      <div className={auraClass} data-agent-aura={effectiveKind} aria-hidden="true">
        <div className={[css.ambientAuraGlow, effectiveKind === 'paused' ? css.ambientAuraGlowPaused : ''].join(' ')} />
      </div>
      {showProgress && (
        <div className={css.progressTrack} data-agent-progress="true" aria-hidden="true">
          <div className={css.progressSweep} />
        </div>
      )}
      {highlightStyle !== undefined && (
        <div key={`hl-${String(shown.sequence)}`} className={highlightClass} style={highlightStyle} aria-hidden="true" />
      )}
      <CursorCluster action={shown} effectiveKind={effectiveKind} label={label} />
    </div>
  )
}
