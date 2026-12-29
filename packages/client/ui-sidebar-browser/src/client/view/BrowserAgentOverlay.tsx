/** Borderless continuous-glide cursor, 2x2 dot matrix, smart-flip white status pill, takeover controls, and Stop button. */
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
  /** Cancels the currently running Agent turn for this session when clicked. */
  readonly onStop?: (() => void) | undefined
  /** Toggles human takeover mode (true = pause queued browser tools for manual interaction; false = resume). */
  readonly onTakeOver?: ((active: boolean) => void) | undefined
  /** Localized copy resolver for the `sidebarBrowser` namespace. */
  readonly t: PropsLocale<'sidebarBrowser'>['t']
}

const EXIT_FADE_MS = 220

function sanitizeTargetLabel(raw: string | undefined): string | undefined {
  if (raw === undefined) return undefined
  const trimmed = raw.replace(/\s+/g, ' ').trim()
  if (trimmed.length === 0) return undefined
  // Suppress raw @eN refs and CSS selectors so the floating pill stays human-readable.
  if (/^@e\d+$/i.test(trimmed)) return undefined
  if (/^[#.[][\w\-.:[\]="'\s>+~()]+$/.test(trimmed)) return undefined
  return trimmed.length > 42 ? `${trimmed.slice(0, 41)}…` : trimmed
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
    case 'takeover':
      return t('agent.takeoverActive')
    default:
      return t('agent.operating')
  }
}

function PointerGlyph(): ReactNode {
  return (
    <svg className={css.tipGlyph} viewBox="-3 -3 40 40" aria-hidden="true">
      <path
        fill="#0f141e"
        stroke="#ffffff"
        strokeWidth="3.2"
        paintOrder="stroke"
        d="M1.833 4.652Q0 0 4.652 1.833L27.883 10.984Q33 13 27.945 15.167L21.941 17.739Q19 19 17.739 21.941L15.167 27.945Q13 33 10.984 27.883Z"
      />
    </svg>
  )
}

function TakeOverGlyph(): ReactNode {
  return (
    <svg className={css.controlIcon} viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <rect x="4" y="3.25" width="2.75" height="9.5" rx="1" fill="currentColor" />
      <rect x="9.25" y="3.25" width="2.75" height="9.5" rx="1" fill="currentColor" />
    </svg>
  )
}

function ResumeGlyph(): ReactNode {
  return (
    <svg className={css.controlIcon} viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path d="M5 3.4L12.6 8L5 12.6V3.4Z" fill="currentColor" />
    </svg>
  )
}

function DotMatrix({ paused }: { readonly paused: boolean }): ReactNode {
  if (paused) {
    return (
      <span className={css.dotGrid} aria-hidden="true" data-agent-dots="paused">
        <span className={[css.dot, css.dotPaused].join(' ')} />
        <span className={[css.dot, css.dotPaused].join(' ')} />
        <span className={[css.dot, css.dotPaused].join(' ')} />
        <span className={[css.dot, css.dotPaused].join(' ')} />
      </span>
    )
  }
  return (
    <span className={css.dotGrid} aria-hidden="true" data-agent-dots="active">
      <span className={css.dot} />
      <span className={[css.dot, css.dot2].join(' ')} />
      <span className={[css.dot, css.dot3].join(' ')} />
      <span className={[css.dot, css.dot4].join(' ')} />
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
  const x = action.x ?? Math.round(width * 0.46)
  const y = action.y ?? Math.round(height * 0.34)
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
  const flipLeft = rightRoom < 268 ? leftRoom > rightRoom : (anchorX / width) > 0.62
  const nearTop = (anchorY / height) < 0.08
  const nearBottom = (anchorY / height) > 0.82
  const anchorClass = flipLeft
    ? (nearTop ? [css.cueAnchor, css.cueAnchorLeftDown].join(' ') : nearBottom ? [css.cueAnchor, css.cueAnchorLeftUp].join(' ') : [css.cueAnchor, css.cueAnchorLeft].join(' '))
    : (nearTop ? [css.cueAnchor, css.cueAnchorDown].join(' ') : nearBottom ? [css.cueAnchor, css.cueAnchorUp].join(' ') : css.cueAnchor)
  const showPointer = effectiveKind !== 'paused' && hasExplicitPoint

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
          <DotMatrix paused={effectiveKind === 'paused'} />
          <span className={css.floatingPill}>{label}</span>
        </div>
      </div>
    </div>
  )
}

/**
 * Render borderless continuous-glide cursor, 2x2 dot matrix, smart-flip white status pill, target highlight,
 * human takeover controls, and Stop button.
 * @param props - Latest lease-scoped action telemetry, page loading state, optional stop/takeover callbacks, and localized copy.
 * @returns Overlay elements while the Agent is active or fading out, or null when idle.
 */
export function BrowserAgentOverlay({ action, pageLoading, onStop, onTakeOver, t }: BrowserAgentOverlayProps): ReactNode {
  const active = action !== undefined && action.kind !== 'idle' ? action : undefined
  const [retained, setRetained] = useState<DesktopBrowserAgentActionEvent | undefined>(active)
  const [leaving, setLeaving] = useState(false)
  const [stopping, setStopping] = useState(false)
  const [elapsedSec, setElapsedSec] = useState(0)
  const seenLoadingSeq = useRef<number | undefined>(undefined)
  const timerBaseline = useRef<{ readonly key: string; readonly startedAt: number }>({ key: '', startedAt: 0 })

  useEffect(() => {
    if (active !== undefined) {
      setRetained(active)
      setLeaving(false)
      return
    }
    setStopping(false)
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
    : shown.kind === 'paused' || shown.kind === 'takeover'
      ? shown.kind
      : loadingFinishedAfterStart
        ? 'thinking'
        : pageLoading === true && (shown.kind === 'navigate' || shown.kind === 'loading' || shown.kind === 'thinking')
          ? 'loading'
          : shown.kind

  const timedKind = effectiveKind === 'thinking' || effectiveKind === 'loading' || effectiveKind === 'wait'
  const timerKey = shown === undefined || effectiveKind === undefined ? '' : `${String(shown.sequence)}:${effectiveKind}`
  if (timerKey !== timerBaseline.current.key && shown !== undefined && effectiveKind !== undefined) {
    // Preserve host-provided startedAt when the kind matches; start a fresh clock on client-derived phase flips.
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

  const takeover = effectiveKind === 'takeover'
  const label = actionLabel(effectiveKind, shown, elapsedSec, t)
  const showProgress = effectiveKind === 'loading' || (pageLoading === true && effectiveKind !== 'paused' && !takeover)
  const rect = effectiveKind === 'paused' || takeover ? undefined : shown.rect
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

  const handleStop = (): void => {
    if (stopping || onStop === undefined) return
    setStopping(true)
    onStop()
  }

  // Dodge bottom-left controls to bottom-right whenever the Agent cursor works near the bottom-left corner.
  const cursorX = shown.toX ?? shown.x
  const cursorY = shown.toY ?? shown.y
  const dodgeControlsRight = !takeover
    && cursorX !== undefined
    && cursorY !== undefined
    && cursorX < Math.min(240, vpW * 0.52)
    && cursorY > vpH - 104

  return (
    <div
      className={css.overlay}
      data-agent-browser-overlay={effectiveKind}
      data-leaving={leaving ? 'true' : undefined}
    >
      {showProgress && (
        <div className={css.progressTrack} data-agent-progress="true" aria-hidden="true">
          <div className={css.progressSweep} />
        </div>
      )}
      {highlightStyle !== undefined && (
        <div key={`hl-${String(shown.sequence)}`} className={highlightClass} style={highlightStyle} aria-hidden="true" />
      )}
      {!takeover && <CursorCluster action={shown} effectiveKind={effectiveKind} label={label} />}
      {(onStop !== undefined || onTakeOver !== undefined) && (
        <div
          className={[css.controls, dodgeControlsRight ? css.controlsRight : ''].join(' ')}
          data-agent-controls={takeover ? 'takeover' : 'active'}
          data-controls-dock={dodgeControlsRight ? 'right' : 'left'}
        >
          {onStop !== undefined && (
            <button
              type="button"
              className={css.stopButton}
              disabled={stopping}
              onClick={handleStop}
              aria-label={t(stopping ? 'agent.stopping' : 'agent.stop')}
            >
              <span className={css.stopSquare} aria-hidden="true" />
              <span>{t(stopping ? 'agent.stopping' : 'agent.stop')}</span>
            </button>
          )}
          {onTakeOver !== undefined && !takeover && (
            <button
              type="button"
              className={css.takeoverButton}
              disabled={stopping}
              onClick={() => { onTakeOver(true) }}
              aria-label={t('agent.takeOver')}
            >
              <TakeOverGlyph />
              <span>{t('agent.takeOver')}</span>
            </button>
          )}
          {onTakeOver !== undefined && takeover && (
            <>
              <span className={css.takeoverNotice} role="status">{t('agent.takeoverActive')}</span>
              <button
                type="button"
                className={css.resumeButton}
                disabled={stopping}
                onClick={() => { onTakeOver(false) }}
                aria-label={t('agent.resumeAgent')}
              >
                <ResumeGlyph />
                <span>{t('agent.resumeAgent')}</span>
              </button>
            </>
          )}
        </div>
      )}
    </div>
  )
}
