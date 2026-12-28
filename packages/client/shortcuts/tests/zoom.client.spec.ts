/** Discrete Desktop zoom stops and clamping behavior. */
import { describe, expect, it } from 'vitest'
import { DESKTOP_ZOOM_FACTORS, DESKTOP_ZOOM_MAX, DESKTOP_ZOOM_MIN, stepDesktopZoomFactor } from '../src/native.ts'

describe('stepDesktopZoomFactor', () => {
  it('steps smoothly through five-point stops around 100% and clamps at bounds', () => {
    let factor = 1
    const ascending: number[] = []
    for (let i = 0; i < 13; i += 1) {
      factor = stepDesktopZoomFactor(factor, 1)
      ascending.push(factor)
    }
    expect(ascending).toEqual([1.05, 1.1, 1.15, 1.2, 1.25, 1.3, 1.4, 1.5, 1.75, 2, 2.5, 3, 3])
    expect(stepDesktopZoomFactor(factor, 0)).toBe(1)

    factor = 1
    const descending: number[] = []
    for (let i = 0; i < 8; i += 1) {
      factor = stepDesktopZoomFactor(factor, -1)
      descending.push(factor)
    }
    expect(descending).toEqual([0.95, 0.9, 0.85, 0.8, 0.75, 0.67, 0.5, 0.5])
    expect(DESKTOP_ZOOM_MIN).toBe(DESKTOP_ZOOM_FACTORS[0])
    expect(DESKTOP_ZOOM_MAX).toBe(DESKTOP_ZOOM_FACTORS.at(-1))
  })

  it('tolerates small Chromium floating-point drift and non-finite inputs', () => {
    expect(stepDesktopZoomFactor(1.000001, 1)).toBe(1.05)
    expect(stepDesktopZoomFactor(1.099999, 1)).toBe(1.15)
    expect(stepDesktopZoomFactor(1.000001, -1)).toBe(0.95)
    expect(stepDesktopZoomFactor(Number.NaN, 1)).toBe(1)
    expect(stepDesktopZoomFactor(0, -1)).toBe(1)
  })
})
