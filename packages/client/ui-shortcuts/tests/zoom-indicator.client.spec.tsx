// @vitest-environment jsdom
/** Floating Desktop zoom HUD pill lifecycle, controls, and Ctrl/Cmd + Wheel forwarding. */
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import { DESKTOP_ZOOM_MAX, DESKTOP_ZOOM_MIN, stepDesktopZoomFactor, type DesktopZoomApi, type DesktopZoomState } from '@deepseek-ai/dsh-client-shortcuts/protocol'
import { ZoomIndicator } from '../src/client/ZoomIndicator.tsx'
import { zh } from '../src/client/locales.ts'

afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

function stubZoom(initial = 1) {
  let factor = initial
  const listeners = new Set<(state: DesktopZoomState) => void>()
  const snapshot = (): DesktopZoomState => ({ factor, min: DESKTOP_ZOOM_MIN, max: DESKTOP_ZOOM_MAX })
  const emit = (next: number): DesktopZoomState => {
    factor = next
    const state = snapshot()
    for (const listener of listeners) listener(state)
    return state
  }
  const api: DesktopZoomApi = {
    get: vi.fn(async () => snapshot()),
    step: vi.fn(async (delta: -1 | 0 | 1) => emit(stepDesktopZoomFactor(factor, delta))),
    subscribe: vi.fn((listener) => {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    }),
  }
  return { api, emit }
}

describe('ZoomIndicator', () => {
  it('appears on zoom updates, supports +/-/reset controls, pauses auto-hide on hover/focus, and dismisses', async () => {
    vi.useFakeTimers()
    const { api, emit } = stubZoom(1)
    render(<ZoomIndicator platform="windows" zoom={api} t={makeTranslate(zh)} />)
    expect(screen.queryByRole('status')).toBeNull()

    act(() => { emit(1.1) })
    const pill = screen.getByRole('status', { name: zh['zoom-region'] })
    expect(pill.textContent).toContain('110%')
    expect(screen.getByRole<HTMLButtonElement>('button', { name: zh['zoom-reset'] }).disabled).toBe(false)

    // Hover pauses the auto-hide timer.
    fireEvent.pointerEnter(pill)
    act(() => { vi.advanceTimersByTime(5000) })
    expect(screen.getByRole('status')).toBeTruthy()
    fireEvent.pointerLeave(pill)

    // Click zoom in and reset.
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: zh['zoom-in'] })) })
    expect(screen.getByRole('status').textContent).toContain('125%')
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: zh['zoom-reset'] })) })
    expect(screen.getByRole('status').textContent).toContain('100%')
    expect(screen.getByRole<HTMLButtonElement>('button', { name: zh['zoom-reset'] }).disabled).toBe(true)

    // Focus pauses auto-hide; blur outside resumes it.
    const outButton = screen.getByRole('button', { name: zh['zoom-out'] })
    fireEvent.focus(outButton)
    act(() => { vi.advanceTimersByTime(5000) })
    expect(screen.getByRole('status')).toBeTruthy()
    fireEvent.blur(outButton, { relatedTarget: document.body })
    act(() => { vi.advanceTimersByTime(2200) })
    expect(screen.queryByRole('status')).toBeNull()

    // Escape and outside pointerdown dismiss immediately.
    act(() => { emit(0.5) })
    expect(screen.getByRole<HTMLButtonElement>('button', { name: zh['zoom-out'] }).disabled).toBe(true)
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(screen.queryByRole('status')).toBeNull()

    act(() => { emit(3) })
    expect(screen.getByRole<HTMLButtonElement>('button', { name: zh['zoom-in'] }).disabled).toBe(true)
    fireEvent.pointerDown(screen.getByRole('status'))
    expect(screen.getByRole('status')).toBeTruthy()
    fireEvent.pointerDown(document.body)
    expect(screen.queryByRole('status')).toBeNull()
  })

  it('forwards unclaimed Ctrl/Cmd + Wheel gestures with cooldown while respecting prevented viewers', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(1000)
    const { api } = stubZoom(1)
    render(<ZoomIndicator platform="windows" zoom={api} t={makeTranslate(zh)} />)

    // Unclaimed Ctrl + Wheel up zooms in once; rapid follow-up inside cooldown is throttled.
    await act(async () => {
      window.dispatchEvent(new WheelEvent('wheel', { deltaY: -100, ctrlKey: true, cancelable: true }))
      window.dispatchEvent(new WheelEvent('wheel', { deltaY: -100, ctrlKey: true, cancelable: true }))
    })
    expect(api.step).toHaveBeenCalledTimes(1)
    expect(api.step).toHaveBeenCalledWith(1)

    // After cooldown, Ctrl + Wheel down zooms out.
    vi.setSystemTime(1200)
    await act(async () => {
      window.dispatchEvent(new WheelEvent('wheel', { deltaY: 100, ctrlKey: true, cancelable: true }))
    })
    expect(api.step).toHaveBeenCalledTimes(2)
    expect(api.step).toHaveBeenCalledWith(-1)

    // Already-handled wheel events (e.g. PDF/Image viewer) are left untouched.
    vi.setSystemTime(1500)
    const handled = new WheelEvent('wheel', { deltaY: -100, ctrlKey: true, cancelable: true })
    handled.preventDefault()
    await act(async () => { window.dispatchEvent(handled) })
    expect(api.step).toHaveBeenCalledTimes(2)
  })
})
