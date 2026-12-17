/** Browser-style floating zoom HUD pill for Desktop whole-window zoom. */
import { useCallback, useEffect, useRef, useState, type CSSProperties } from 'react'
import type { DesktopZoomApi, DesktopZoomState, ShortcutPlatform } from '@deepseek-ai/dsh-client-shortcuts/protocol'
import type { InjectFace, PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
import css from './ZoomIndicator.module.css'

/** Auto-hide delay after the most recent zoom interaction. */
const HIDE_DELAY_MS = 2200

/** Minimum interval between wheel-triggered zoom steps so trackpad/fast scrolls do not overshoot. */
const WHEEL_COOLDOWN_MS = 120

/** Floating-point boundary tolerance matching Chromium zoom-factor precision. */
const BOUND_EPSILON = 0.005

/** Injected Desktop zoom bridge and platform identity. */
export interface ZoomIndicatorInjected {
  readonly platform: ShortcutPlatform
  readonly zoom: DesktopZoomApi
}

/** Props of the floating Desktop zoom indicator overlay. */
export type ZoomIndicatorProps = PropsLocale<'shortcuts'> & InjectFace<ZoomIndicatorInjected>

function MinusGlyph() {
  return (
    <svg aria-hidden="true" width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round">
      <path d="M3.5 8h9" />
    </svg>
  )
}

function PlusGlyph() {
  return (
    <svg aria-hidden="true" width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round">
      <path d="M8 3.5v9M3.5 8h9" />
    </svg>
  )
}

/**
 * Display a transient top-right zoom capsule (`110%  −  +  |  重置`) whenever Desktop zoom changes,
 * and forward unclaimed `Ctrl/Cmd + Wheel` gestures through the same stepped zoom scale.
 * @param props - Desktop zoom bridge, platform, and localized labels.
 * @returns the floating zoom pill while visible, or null when idle.
 */
export function ZoomIndicator({ platform, zoom, t }: ZoomIndicatorProps) {
  const [state, setState] = useState<DesktopZoomState | null>(null)
  const [visible, setVisible] = useState(false)
  const pillRef = useRef<HTMLDivElement | null>(null)
  const timerRef = useRef<number | null>(null)
  const hoveredRef = useRef(false)
  const focusedRef = useRef(false)
  const lastWheelAtRef = useRef(0)

  const clearTimer = useCallback((): void => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current)
      timerRef.current = null
    }
  }, [])

  const scheduleHide = useCallback((): void => {
    clearTimer()
    if (hoveredRef.current || focusedRef.current) return
    timerRef.current = window.setTimeout(() => {
      timerRef.current = null
      setVisible(false)
    }, HIDE_DELAY_MS)
  }, [clearTimer])

  const reveal = useCallback((next: DesktopZoomState): void => {
    setState(next)
    setVisible(true)
    scheduleHide()
  }, [scheduleHide])

  const runStep = useCallback((delta: -1 | 0 | 1): void => {
    void zoom.step(delta).then(reveal).catch((_error: unknown) => {
      // Main-process shutdown can cancel an in-flight zoom IPC cleanly.
    })
  }, [reveal, zoom])

  useEffect(() => {
    const off = zoom.subscribe(reveal)
    return () => {
      off()
      clearTimer()
    }
  }, [clearTimer, reveal, zoom])

  useEffect(() => {
    const onWheel = (event: WheelEvent): void => {
      if (event.defaultPrevented || event.altKey || event.deltaY === 0) return
      const primary = platform === 'macos' ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey
      if (!primary) return
      event.preventDefault()
      const now = Date.now()
      if (now - lastWheelAtRef.current < WHEEL_COOLDOWN_MS) return
      lastWheelAtRef.current = now
      runStep(event.deltaY < 0 ? 1 : -1)
    }
    window.addEventListener('wheel', onWheel, { passive: false })
    return () => { window.removeEventListener('wheel', onWheel) }
  }, [platform, runStep])

  useEffect(() => {
    if (!visible) return
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        clearTimer()
        setVisible(false)
      }
    }
    const onPointerDown = (event: PointerEvent): void => {
      if (event.target instanceof Node && pillRef.current?.contains(event.target) === true) return
      clearTimer()
      setVisible(false)
    }
    window.addEventListener('keydown', onKeyDown)
    window.addEventListener('pointerdown', onPointerDown)
    return () => {
      window.removeEventListener('keydown', onKeyDown)
      window.removeEventListener('pointerdown', onPointerDown)
    }
  }, [clearTimer, visible])

  if (!visible || state === null) return null

  const percent = Math.round(state.factor * 100)
  const atMin = state.factor <= state.min + BOUND_EPSILON
  const atMax = state.factor >= state.max - BOUND_EPSILON
  const atDefault = Math.abs(state.factor - 1) <= BOUND_EPSILON
  const pillStyle: CSSProperties & Record<'--dsh-zoom-factor', string> = {
    '--dsh-zoom-factor': String(state.factor),
  }

  return (
    <div
      ref={pillRef}
      role="status"
      aria-live="polite"
      aria-label={t('zoom-region')}
      className={css.pill}
      style={pillStyle}
      data-zoom-indicator=""
      onPointerEnter={() => { hoveredRef.current = true; clearTimer() }}
      onPointerLeave={() => { hoveredRef.current = false; scheduleHide() }}
      onFocus={() => { focusedRef.current = true; clearTimer() }}
      onBlur={(event) => {
        if (event.relatedTarget instanceof Node && pillRef.current?.contains(event.relatedTarget) === true) return
        focusedRef.current = false
        scheduleHide()
      }}
    >
      <span className={css.percent}>{percent}%</span>
      <button
        type="button"
        className={css.step}
        aria-label={t('zoom-out')}
        title={t('zoom-out')}
        disabled={atMin}
        onClick={() => { runStep(-1) }}
      >
        <MinusGlyph />
      </button>
      <button
        type="button"
        className={css.step}
        aria-label={t('zoom-in')}
        title={t('zoom-in')}
        disabled={atMax}
        onClick={() => { runStep(1) }}
      >
        <PlusGlyph />
      </button>
      <span className={css.divider} aria-hidden="true" />
      <button
        type="button"
        className={css.reset}
        aria-label={t('zoom-reset')}
        disabled={atDefault}
        onClick={() => { runStep(0) }}
      >
        {t('zoom-reset')}
      </button>
    </div>
  )
}
