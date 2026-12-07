// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { StateDot } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { StateDotState } from '@deepseek-ai/dsh-client-ui-primitives/client'

afterEach(cleanup)

describe('StateDot', () => {
  it.each(['done', 'warning', 'ongoing', 'error', 'idle'] as const)('renders state %s as data-state', (state) => {
    const { container } = render(<StateDot state={state} />)
    const dot = container.firstElementChild as HTMLElement
    expect(dot.dataset['state']).toBe(state)
    expect(dot.getAttribute('aria-hidden')).toBe('true')
  })

  it('solid states are spans; ongoing is an svg loading spinner', () => {
    const { container, rerender } = render(<StateDot state="done" />)
    expect(container.firstElementChild?.tagName).toBe('SPAN')
    rerender(<StateDot state="ongoing" />)
    const spinner = container.firstElementChild as SVGSVGElement
    expect(spinner.tagName).toBe('svg')
    expect(spinner.querySelectorAll('rect')).toHaveLength(0)
    expect(spinner.getAttribute('viewBox')).toBe('0 0 24 24')
    expect(spinner.querySelector('g')).not.toBeNull()
    const rings = spinner.querySelectorAll('circle')
    expect(rings).toHaveLength(2)
    expect([...rings].map(ring => ring.getAttribute('r'))).toEqual(['9.5', '9.5'])
  })

  it('sizes via the size prop in both shapes', () => {
    const { container, rerender } = render(<StateDot state="done" size={12} />)
    const dot = container.firstElementChild as HTMLElement
    expect(dot.style.width).toBe('12px')
    expect(dot.style.height).toBe('12px')
    rerender(<StateDot state="ongoing" size={12} />)
    const ring = container.firstElementChild as SVGSVGElement
    expect(ring.getAttribute('width')).toBe('12')
    expect(ring.getAttribute('height')).toBe('12')
  })

  it('defaults solid dots to 10px and the ongoing loader to 14px', () => {
    const { container, rerender } = render(<StateDot state="done" />)
    const dot = container.firstElementChild as HTMLElement
    expect(dot.style.width).toBe('10px')
    expect(dot.style.height).toBe('10px')
    rerender(<StateDot state="ongoing" />)
    const spinner = container.firstElementChild as SVGSVGElement
    expect(spinner.getAttribute('width')).toBe('14')
    expect(spinner.getAttribute('height')).toBe('14')
  })

  it('rejects unknown states at the type level', () => {
    const bad = (state: StateDotState) => state
    // @ts-expect-error 'paused' is not one of the five states
    expect(bad('paused')).toBe('paused')
  })
})

it('renders completed steps with a check and pending steps without one', () => {
  const { container, rerender } = render(<StateDot state="done" appearance="step" size={16} />)
  expect(container.querySelector('[data-state="done"] svg')).toBeTruthy()
  rerender(<StateDot state="idle" appearance="step" size={16} />)
  expect(container.querySelector('[data-state="idle"] svg')).toBeNull()
  expect(container.firstElementChild?.className).toContain('step')
})

describe('StateDot pixel-grid loaders', () => {
  /** The nine cells of one rendered grid, in document order. */
  const cells = (container: HTMLElement): HTMLElement[] => [...container.querySelectorAll<HTMLElement>('[data-state="ongoing"] > span')]

  /** Each cell's animation-delay custom property, or undefined for the still pivot. */
  const delays = (container: HTMLElement): (string | undefined)[] => cells(container)
    .map(cell => cell.style.getPropertyValue('--dsh-pixel-delay') || undefined)

  it.each([
    ['orbit', 950, [0, 110, 220, 770, null, 330, 660, 550, 440]],
    ['drive', 650, [90, 180, 270, 0, 90, 180, 90, 180, 270]],
    ['dots', 650, [90, 180, 270, 0, 90, 180, 90, 180, 270]],
    ['surfer', 650, [90, 180, 270, 0, 90, 180, 90, 180, 270]],
  ] as const)('renders the %s pattern as a 3x3 grid with its own delays', (loader, dur, expected) => {
    const { container } = render(<StateDot state="ongoing" loader={loader} />)
    const grid = container.firstElementChild as HTMLElement
    expect(grid.tagName).toBe('SPAN')
    expect(grid.dataset['state']).toBe('ongoing')
    expect(grid.dataset['loader']).toBe(loader)
    expect(grid.getAttribute('aria-hidden')).toBe('true')
    expect(grid.querySelectorAll('svg')).toHaveLength(0)
    expect(cells(container)).toHaveLength(9)
    expect(delays(container)).toEqual(expected.map(delay => delay === null ? undefined : `${delay}ms`))
    for (const cell of cells(container)) {
      if (cell.style.getPropertyValue('--dsh-pixel-delay') === '') continue
      expect(cell.style.getPropertyValue('--dsh-pixel-dur')).toBe(`${dur}ms`)
    }
  })

  it('leaves orbit’s center cell as the dim still pivot', () => {
    const { container } = render(<StateDot state="ongoing" loader="orbit" />)
    const pivot = cells(container)[4]!
    expect(pivot.style.getPropertyValue('--dsh-pixel-delay')).toBe('')
    expect(pivot.style.getPropertyValue('--dsh-pixel-dur')).toBe('')
    expect(pivot.className).toContain('pixelPivot')
    expect(pivot.className).not.toContain('pixelRound')
  })

  it('rounds only the dots pattern', () => {
    const { container, rerender } = render(<StateDot state="ongoing" loader="dots" />)
    expect(cells(container).every(cell => cell.className.includes('pixelRound'))).toBe(true)
    rerender(<StateDot state="ongoing" loader="drive" />)
    expect(cells(container).some(cell => cell.className.includes('pixelRound'))).toBe(false)
  })

  it('keeps the natural 15px grid unless a size asks for another edge', () => {
    const { container, rerender } = render(<StateDot state="ongoing" loader="drive" />)
    expect(container.firstElementChild?.getAttribute('style')).toBeNull()
    rerender(<StateDot state="ongoing" loader="drive" size={15} />)
    expect(container.firstElementChild?.getAttribute('style')).toBeNull()
    rerender(<StateDot state="ongoing" loader="drive" size={14} />)
    expect(container.firstElementChild?.getAttribute('style')).toBeNull()
    rerender(<StateDot state="ongoing" loader="drive" size={30} />)
    const grid = container.firstElementChild as HTMLElement
    expect(grid.style.getPropertyValue('--dsh-pixel-cell')).toBe('8px')
    expect(grid.style.getPropertyValue('--dsh-pixel-gap')).toBe('3px')
  })

  it('keeps the ring for the default loader and every non-ongoing state', () => {
    const { container, rerender } = render(<StateDot state="ongoing" />)
    expect(container.querySelector('svg')).not.toBeNull()
    expect(container.querySelector('[data-loader]')).toBeNull()
    rerender(<StateDot state="ongoing" loader="ring" />)
    expect(container.querySelector('svg')).not.toBeNull()
    rerender(<StateDot state="done" loader="orbit" />)
    expect(container.querySelector('svg')).toBeNull()
    expect(container.querySelector('[data-loader]')).toBeNull()
  })

  it('pins pixel-grid animations to document time zero on mount and on restart', () => {
    const animations = [{ startTime: 42 }]
    const getAnimations = vi.fn(() => animations)
    const proto = Element.prototype as { getAnimations?: () => { startTime: number }[] }
    proto.getAnimations = getAnimations
    try {
      const { container, unmount } = render(<StateDot state="ongoing" loader="orbit" />)
      expect(getAnimations).toHaveBeenCalledWith({ subtree: true })
      expect(animations[0]!.startTime).toBe(0)
      animations[0]!.startTime = 512
      container.querySelector('[data-loader="orbit"]')!.dispatchEvent(new Event('animationstart', { bubbles: true }))
      expect(animations[0]!.startTime).toBe(0)
      unmount()
      expect(getAnimations).toHaveBeenCalledTimes(2)
    } finally {
      delete proto.getAnimations
    }
  })
})

describe('StateDot ongoing phase', () => {
  it('pins every loader animation to document time zero on mount', () => {
    const animations = [{ startTime: 42 }, { startTime: 7 }]
    const getAnimations = vi.fn(() => animations)
    const proto = SVGElement.prototype as { getAnimations?: () => { startTime: number }[] }
    proto.getAnimations = getAnimations
    try {
      const { unmount } = render(<StateDot state="ongoing" />)
      expect(getAnimations).toHaveBeenCalledWith({ subtree: true })
      expect(animations.map(animation => animation.startTime)).toEqual([0, 0])
      unmount()
      expect(getAnimations).toHaveBeenCalledTimes(1)
    } finally {
      delete proto.getAnimations
    }
  })

  it('re-pins animations that restart after mount', () => {
    const animations = [{ startTime: 0 }]
    const proto = SVGElement.prototype as { getAnimations?: () => { startTime: number }[] }
    proto.getAnimations = () => animations
    try {
      const { container } = render(<StateDot state="ongoing" />)
      animations[0]!.startTime = 438
      container.querySelector('circle')!.dispatchEvent(new Event('animationstart', { bubbles: true }))
      expect(animations[0]!.startTime).toBe(0)
    } finally {
      delete proto.getAnimations
    }
  })
})
