import { expect, it, vi } from 'vitest'
import { badgeLabel, drawBadge, trayBadge } from '../src/task-badge.ts'

it('bounds counts and paints system type on a borderless dark disc at each scale', () => {
  expect(badgeLabel({ count: 0, badge: 'number' })).toBeUndefined()
  expect(badgeLabel({ count: 1, badge: 'off' })).toBeUndefined()
  expect(badgeLabel({ count: 9, badge: 'dot' })).toBe('')
  const labels = Array.from({ length: 100 }, (_, i) => badgeLabel({ count: i + 1, badge: 'number' }))
  expect(new Set(labels).size).toBe(100)
  expect(labels.at(-1)).toBe('99+')
  const ctx = {
    font: '', fillStyle: '', beginPath: vi.fn(), arc: vi.fn(), fill: vi.fn(), fillText: vi.fn(),
    measureText: () => ({ actualBoundingBoxAscent: 8, actualBoundingBoxDescent: 0 }),
  }
  const canvas = { width: 0, getContext: () => ctx, toDataURL: () => String(canvas.width) }
  vi.stubGlobal('document', { createElement: () => canvas })
  try {
    expect(drawBadge('99+')).toEqual(['16', '24', '32', '48'])
    expect(ctx.arc).toHaveBeenCalledWith(8, 8, 8, 0, Math.PI * 2)
    expect(ctx.font).toContain('Segoe UI')
    expect(ctx.fillStyle).toBe('#ffffff')
    drawBadge('')
    expect(ctx.fillStyle).toBe('#1f2229')
    expect(ctx.fillText).toHaveBeenCalledTimes(4)
  } finally { vi.unstubAllGlobals() }

  const tray = trayBadge(Buffer.alloc(16 * 16 * 4, 23))
  expect(tray[0]).toBe(23)
  const dot = (12 * 16 + 12) * 4
  expect([...tray.subarray(dot, dot + 4)]).toEqual([0x29, 0x22, 0x1f, 0xff])
})
