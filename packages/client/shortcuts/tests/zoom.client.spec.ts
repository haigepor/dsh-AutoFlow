/** Discrete Desktop zoom stops and clamping behavior. */
import { describe, expect, it } from 'vitest'
import { DESKTOP_ZOOM_FACTORS, DESKTOP_ZOOM_MAX, DESKTOP_ZOOM_MIN, stepDesktopZoomFactor } from '../src/native.ts'

describe('stepDesktopZoomFactor', () => {
  it('steps smoothly through browser-aligned stops around 100% and clamps at bounds', () => {
    let factor = 1
    const ascending: number[] = []
    for (let i = 0; i < 10; i += 1) {
      factor = stepDesktopZoomFactor(factor, 1)
      ascending.push(factor)
    }
    expect(ascending).toEqual([1.1, 1.25, 1.5, 1.75, 2, 2.5, 3, 3, 3, 3])
    expect(stepDesktopZoomFactor(factor, 0)).toBe(1)

    factor = 1
    const descending: number[] = []
    for (let i = 0; i < 8; i += 1) {
      factor = stepDesktopZoomFactor(factor, -1)
      descending.push(factor)
    }
    expect(descending).toEqual([0.9, 0.8, 0.75, 0.67, 0.5, 0.5, 0.5, 0.5])
    expect(DESKTOP_ZOOM_MIN).toBe(DESKTOP_ZOOM_FACTORS[0])
    expect(DESKTOP_ZOOM_MAX).toBe(DESKTOP_ZOOM_FACTORS.at(-1))
  })

  it('tolerates small Chromium floating-point drift and non-finite inputs', () => {
    expect(stepDesktopZoomFactor(1.000001, 1)).toBe(1.1)
    expect(stepDesktopZoomFactor(1.099999, 1)).toBe(1.25)
    expect(stepDesktopZoomFactor(1.000001, -1)).toBe(0.9)
    expect(stepDesktopZoomFactor(Number.NaN, 1)).toBe(1)
    expect(stepDesktopZoomFactor(0, -1)).toBe(1)
  })
})
