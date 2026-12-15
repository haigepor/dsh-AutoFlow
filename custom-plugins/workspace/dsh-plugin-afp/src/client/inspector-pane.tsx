/** @jsxRuntime classic */
/** @jsx React.createElement */
/** Resizable right HeroUI inspector sidebar with sticky header and pill close control. */
import type { ReactNode } from 'react'
import type { AfpText } from './contract.ts'

export const INSPECTOR_MIN = 256
export const INSPECTOR_MAX = 560
export const INSPECTOR_DEFAULT = 320
const INSPECTOR_STORAGE_KEY = 'afp.workbench.inspectorWidth'

/** Read persisted inspector width with bounds fallback when storage is unavailable. */
export function readInspectorWidth(): number {
  try {
    const saved = window.localStorage.getItem(INSPECTOR_STORAGE_KEY)
    const width = saved === null ? INSPECTOR_DEFAULT : Number(saved)
    return Number.isFinite(width) ? Math.max(INSPECTOR_MIN, Math.min(INSPECTOR_MAX, width)) : INSPECTOR_DEFAULT
  } catch (_error) {
    // Storage can be unavailable; the inspector still renders at its default width.
    return INSPECTOR_DEFAULT
  }
}

/** Persist inspector width changes without throwing when storage is disabled. */
export function writeInspectorWidth(width: number): void {
  try {
    window.localStorage.setItem(INSPECTOR_STORAGE_KEY, String(Math.round(width)))
  } catch (_error) {
    // Width changes remain active in memory when browser storage is disabled.
  }
}

/** @param React Shared React runtime. @returns Hook managing resizable inspector width and dragging state. */
export function createInspectorWidthHook(React: typeof import('react')) {
  return function useInspectorWidth() {
    const [width, setWidth] = React.useState(readInspectorWidth)
    const [dragging, setDragging] = React.useState(false)
    return { width, setWidth, dragging, setDragging }
  }
}

/** @param React Shared React runtime. @param ui Shared primitives. @returns Resizable right inspector container. */
export function createInspectorPane(React: typeof import('react'), ui: typeof import('@deepseek-ai/dsh-client-ui-primitives/client')) {
  const { Button } = ui

  return function InspectorPane({
    id,
    open,
    width,
    maxWidth = INSPECTOR_MAX,
    dragging,
    onWidthChange,
    onDraggingChange,
    title,
    ariaLabel,
    backLabel,
    onBack,
    headerActions,
    onClose,
    t,
    children,
  }: {
    id: string
    open: boolean
    width: number
    maxWidth?: number
    dragging: boolean
    onWidthChange(width: number): void
    onDraggingChange(dragging: boolean): void
    title?: string
    ariaLabel?: string
    backLabel?: string
    onBack?: () => void
    headerActions?: ReactNode
    onClose: () => void
    t: AfpText
    children: ReactNode
  }) {
    const asideRef = React.useRef<HTMLElement>(null)
    const dragCleanup = React.useRef<(() => void) | null>(null)

    React.useLayoutEffect(() => {
      if (asideRef.current) asideRef.current.inert = !open
    }, [open])

    React.useEffect(() => () => dragCleanup.current?.(), [])

    function clampWidth(value: number) {
      const next = Math.max(INSPECTOR_MIN, Math.min(maxWidth, value))
      onWidthChange(next)
      return next
    }

    function startResize(event: import('react').PointerEvent<HTMLDivElement>) {
      if (event.button !== 0 || dragCleanup.current) return
      event.preventDefault()
      const element = event.currentTarget
      const pointerId = event.pointerId
      const startX = event.clientX
      const startWidth = width
      let latestWidth = width
      if (typeof element.setPointerCapture === 'function') element.setPointerCapture(pointerId)
      onDraggingChange(true)
      const move = (next: PointerEvent) => {
        if (next.pointerId === pointerId) latestWidth = clampWidth(startWidth + startX - next.clientX)
      }
      const finish = () => {
        window.removeEventListener('pointermove', move)
        window.removeEventListener('pointerup', end)
        window.removeEventListener('pointercancel', cancel)
        if (typeof element.hasPointerCapture === 'function' && element.hasPointerCapture(pointerId)) {
          element.releasePointerCapture(pointerId)
        }
        dragCleanup.current = null
        onDraggingChange(false)
        writeInspectorWidth(latestWidth)
      }
      const end = (next: PointerEvent) => { if (next.pointerId === pointerId) { move(next); finish() } }
      const cancel = (next: PointerEvent) => { if (next.pointerId === pointerId) finish() }
      dragCleanup.current = finish
      window.addEventListener('pointermove', move)
      window.addEventListener('pointerup', end)
      window.addEventListener('pointercancel', cancel)
    }

    return <aside
      ref={asideRef}
      id={id}
      className="afp-inspector"
      data-open={open}
      aria-hidden={!open}
      aria-label={ariaLabel}
      aria-labelledby={ariaLabel ? undefined : `${id}-heading`}>
      <div
        className="afp-inspector-resizer"
        role="separator"
        aria-orientation="vertical"
        aria-label={t('resizeSidebar')}
        aria-valuemin={INSPECTOR_MIN}
        aria-valuemax={maxWidth}
        aria-valuenow={width}
        tabIndex={open ? 0 : -1}
        data-dragging={dragging || undefined}
        onPointerDown={startResize}
        onKeyDown={event => {
          if (!['ArrowLeft', 'ArrowRight', 'Home'].includes(event.key)) return
          event.preventDefault()
          const next = event.key === 'Home' ? INSPECTOR_DEFAULT : width + (event.key === 'ArrowLeft' ? 16 : -16)
          writeInspectorWidth(clampWidth(next))
        }}
      />
      <div className="afp-inspector-inner">
        <div className="afp-inspector-head">
          {onBack && backLabel ? <Button size="sm" variant="ghost" className="afp-inspector-back" onClick={onBack}>
            {ui.IconChevronLeftOutlineRegular ? <ui.IconChevronLeftOutlineRegular size={14} /> : null}
            {backLabel}
          </Button> : <h3 id={`${id}-heading`} tabIndex={-1}>{title}</h3>}
          {headerActions}
          <Button
            size="sm"
            variant="ghost"
            className="afp-inspector-close"
            aria-label={t('hideSidebar')}
            title={t('hideSidebar')}
            onClick={onClose}>
            {ui.IconCloseOutlineRegular ? <ui.IconCloseOutlineRegular size={14} /> : t('close')}
          </Button>
        </div>
        <div className="afp-inspector-body">{children}</div>
      </div>
    </aside>
  }
}
