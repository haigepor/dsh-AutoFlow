/** A shared hover/focus layer for navigation rows owned by its parent element. */
import { useEffect, useRef } from 'react'
import { pointerModality } from './input-modality.ts'

/**
 * Render one decorative highlight behind the parent's matching rows.
 * The parent must be positioned; row geometry may change through scrolling or nesting.
 * @param props.className - owner styling for the absolutely positioned layer.
 * @param props.rowSelector - selector for interactive rows inside the parent.
 * @param props.bridgeGaps - follow the nearest vertical row across noninteractive gaps after row entry; off by default.
 * @param props.clearOnSelector - optional selector for nested regions whose hover clears pointer tracking.
 * @returns a pointer-inert layer that follows hovered or focused rows.
 */
export function GlideHighlight({ className, rowSelector, bridgeGaps = false, clearOnSelector }: {
  className: string | undefined
  rowSelector: string
  bridgeGaps?: boolean
  clearOnSelector?: string
}) {
  const layerRef = useRef<HTMLSpanElement>(null)

  useEffect(() => {
    const layer = layerRef.current
    if (layer === null) return
    const container = layer.parentElement
    if (container === null) return

    let pointerRow: HTMLElement | null = null
    let focusRow: HTMLElement | null = null
    let placed = false
    let placementFrame = 0
    const rowFor = (target: EventTarget | null): HTMLElement | null => {
      if (!(target instanceof Element)) return null
      const row = target.closest(rowSelector)
      return row instanceof HTMLElement && container.contains(row) ? row : null
    }
    const hide = (): void => {
      window.cancelAnimationFrame(placementFrame)
      placementFrame = 0
      placed = false
      layer.style.opacity = '0'
      delete layer.dataset.glidePlaced
      delete container.dataset.glideActive
    }
    const borderPx = (value: string): number => Number.parseFloat(value) || 0
    const paintedBox = (row: HTMLElement): { left: number; top: number; width: number; height: number } => {
      const rect = row.getBoundingClientRect()
      const style = window.getComputedStyle(row)
      if (style.backgroundClip !== 'padding-box') return rect
      const leftBorder = borderPx(style.borderLeftWidth)
      const rightBorder = borderPx(style.borderRightWidth)
      const topBorder = borderPx(style.borderTopWidth)
      const bottomBorder = borderPx(style.borderBottomWidth)
      return {
        left: rect.left + leftBorder,
        top: rect.top + topBorder,
        width: rect.width - leftBorder - rightBorder,
        height: rect.height - topBorder - bottomBorder,
      }
    }
    const show = (row: HTMLElement | null): void => {
      if (row === null || !container.contains(row)) { hide(); return }
      const parentRect = container.getBoundingClientRect()
      const rowRect = paintedBox(row)
      layer.style.left = `${String(rowRect.left - parentRect.left + container.scrollLeft)}px`
      layer.style.top = `${String(rowRect.top - parentRect.top + container.scrollTop)}px`
      layer.style.width = `${String(rowRect.width)}px`
      layer.style.height = `${String(rowRect.height)}px`
      if (!placed) {
        // 首次定位和隐藏后重新进入只淡入，避免高亮从左上角或旧行位置飞入。
        placed = true
        void layer.offsetWidth
        window.cancelAnimationFrame(placementFrame)
        placementFrame = window.requestAnimationFrame(() => { layer.dataset.glidePlaced = 'true' })
      }
      layer.style.opacity = '1'
      container.dataset.glideActive = 'true'
    }
    const onPointerOver = (event: PointerEvent): void => {
      const row = rowFor(event.target)
      if (row === null) {
        if (clearOnSelector !== undefined && event.target instanceof Element && event.target.closest(clearOnSelector) !== null) {
          pointerRow = null
          show(focusRow)
        }
        return
      }
      pointerRow = row
      show(row)
    }
    const onPointerMove = (event: PointerEvent): void => {
      const hoveredRow = rowFor(event.target)
      if (hoveredRow !== null) {
        if (pointerRow !== hoveredRow) {
          pointerRow = hoveredRow
          show(hoveredRow)
        }
        return
      }
      if (!bridgeGaps || pointerRow === null) return
      let nearest = pointerRow
      let distance = Infinity
      // 分类标题不接收高亮；经过间隙时提前向最近的选项滑动，避免入行后才追赶。
      for (const row of container.querySelectorAll<HTMLElement>(rowSelector)) {
        const rect = row.getBoundingClientRect()
        if (rect.height === 0) continue
        const nextDistance = Math.abs(event.clientY - rect.top - rect.height / 2)
        if (nextDistance < distance) { nearest = row; distance = nextDistance }
      }
      if (nearest === pointerRow) return
      pointerRow = nearest
      show(nearest)
    }
    const onPointerDown = (): void => {
      focusRow = null
    }
    const onPointerLeave = (): void => {
      pointerRow = null
      show(focusRow)
    }
    const onFocusIn = (event: FocusEvent): void => {
      if (pointerModality()) {
        focusRow = null
        return
      }
      focusRow = rowFor(event.target)
      if (focusRow !== null) show(focusRow)
    }
    const onFocusOut = (event: FocusEvent): void => {
      focusRow = pointerModality() ? null : rowFor(event.relatedTarget)
      show(focusRow ?? pointerRow)
    }
    const affectsRows = (target: EventTarget | null): boolean => {
      if (target === container) return true
      if (!(target instanceof Node)) return false
      if (target.contains(container)) return true
      // 行内滚动（如长会话标题跑马灯）不会改变行本身位置，只响应包裹行的滚动容器。
      return container.contains(target)
        && target instanceof Element
        && target.closest(rowSelector) === null
        && target.querySelector(rowSelector) !== null
    }
    const onScroll = (event: Event): void => {
      if (!affectsRows(event.target)) return
      // 滚动后旧指针行可能已离开视口，键盘焦点仍保持定位。
      pointerRow = null
      show(focusRow)
    }
    const onDragStart = (): void => {
      pointerRow = null
      hide()
    }

    container.addEventListener('pointerover', onPointerOver)
    container.addEventListener('pointermove', onPointerMove)
    container.addEventListener('pointerdown', onPointerDown)
    container.addEventListener('pointerleave', onPointerLeave)
    container.addEventListener('focusin', onFocusIn)
    container.addEventListener('focusout', onFocusOut)
    document.addEventListener('scroll', onScroll, { capture: true, passive: true })
    container.addEventListener('dragstart', onDragStart)
    return () => {
      window.cancelAnimationFrame(placementFrame)
      container.removeEventListener('pointerover', onPointerOver)
      container.removeEventListener('pointermove', onPointerMove)
      container.removeEventListener('pointerdown', onPointerDown)
      container.removeEventListener('pointerleave', onPointerLeave)
      container.removeEventListener('focusin', onFocusIn)
      container.removeEventListener('focusout', onFocusOut)
      document.removeEventListener('scroll', onScroll, true)
      container.removeEventListener('dragstart', onDragStart)
      layer.style.opacity = '0'
      delete layer.dataset.glidePlaced
      delete container.dataset.glideActive
    }
  }, [className, rowSelector, bridgeGaps, clearOnSelector])

  return className === undefined ? null : <span ref={layerRef} className={className} aria-hidden="true" />
}
