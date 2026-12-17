import { expect, it } from 'vitest'
import { encodeBadgePng, renderBadgeRgba, taskBadge } from '../src/task-badge.ts'

it('renders Kettu-style red multi-DPI PNG badges and distinct counts with smooth anti-aliasing', () => {
  const counts16 = new Set<string>()
  const counts32 = new Set<string>()
  for (let i = 1; i <= 100; i++) {
    const label = i === 100 ? '99+' : String(i)
    const rgba16 = renderBadgeRgba(label, 16)
    expect(rgba16.length).toBe(16 * 16 * 4)
    expect(rgba16.readUInt32LE(0)).toBe(0)
    counts16.add(rgba16.toString('hex'))

    const rgba32 = renderBadgeRgba(label, 32)
    expect(rgba32.length).toBe(32 * 32 * 4)
    expect(rgba32.readUInt32LE(0)).toBe(0)
    counts32.add(rgba32.toString('hex'))
  }
  expect(counts16.size).toBe(100)
  expect(counts32.size).toBe(100)

  // Red disc (#FF3B30) interior and crisp white digit ink, with smooth anti-aliased edges.
  const one32 = renderBadgeRgba('1', 32)
  const discOffset = (8 * 32 + 8) * 4
  expect([one32[discOffset], one32[discOffset + 1], one32[discOffset + 2], one32[discOffset + 3]]).toEqual([0xff, 0x3b, 0x30, 0xff])
  let hasWhiteInk = false
  let hasAntiAliasedAlpha = false
  for (let offset = 0; offset < one32.length; offset += 4) {
    if (one32[offset] === 0xff && one32[offset + 1] === 0xff && one32[offset + 2] === 0xff && one32[offset + 3] === 0xff) {
      hasWhiteInk = true
    }
    const alpha = one32[offset + 3] ?? 0
    if (alpha > 0 && alpha < 255) hasAntiAliasedAlpha = true
  }
  expect(hasWhiteInk).toBe(true)
  expect(hasAntiAliasedAlpha).toBe(true)

  // Valid PNG signature and IHDR dimensions for 1x, 1.5x, 2x, 3x.
  for (const size of [16, 24, 32, 48]) {
    const png = encodeBadgePng('1', size)
    expect(png.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))).toBe(true)
    expect(png.readUInt32BE(16)).toBe(size)
    expect(png.readUInt32BE(20)).toBe(size)
  }

  // Tray corner dot composites red (#FF3B30 -> BGRA 0x30, 0x3b, 0xff, 0xff) without disturbing top-left.
  const tray = taskBadge('', Buffer.alloc(16 * 16 * 4, 23))
  expect(tray[0]).toBe(23)
  const dotOffset = (12 * 16 + 12) * 4
  expect([tray[dotOffset], tray[dotOffset + 1], tray[dotOffset + 2], tray[dotOffset + 3]]).toEqual([0x30, 0x3b, 0xff, 0xff])
})
