import { expect, it } from 'vitest'
import { taskBadge } from '../src/task-badge.ts'

it('draws distinct task counts within 16px and 32px HiDPI Windows overlays with smooth anti-aliased edges', () => {
  const counts16 = new Set<string>()
  const counts32 = new Set<string>()
  for (let i = 1; i <= 100; i++) {
    const label = i === 100 ? '99+' : String(i)
    const bitmap16 = taskBadge(label)
    expect(bitmap16.length).toBe(16 * 16 * 4)
    expect(bitmap16.readUInt32LE(0)).toBe(0)
    counts16.add(bitmap16.toString('hex'))

    const bitmap32 = taskBadge(label, undefined, 32)
    expect(bitmap32.length).toBe(32 * 32 * 4)
    expect(bitmap32.readUInt32LE(0)).toBe(0)
    counts32.add(bitmap32.toString('hex'))
  }
  expect(counts16.size).toBe(100)
  expect(counts32.size).toBe(100)

  const one32 = taskBadge('1', undefined, 32)
  // Center stem of "1" is pure white and dark interior around it is charcoal #111111.
  expect(one32.readUInt32LE((16 * 32 + 16) * 4)).toBe(0xffffffff)
  expect(one32.readUInt32LE((8 * 32 + 8) * 4)).toBe(0xff111111)
  // Supersampled edge pixels produce intermediate alpha values rather than binary jagged steps.
  let hasAntiAliasedAlpha = false
  for (let offset = 3; offset < one32.length; offset += 4) {
    const alpha = one32[offset] ?? 0
    if (alpha > 0 && alpha < 255) {
      hasAntiAliasedAlpha = true
      break
    }
  }
  expect(hasAntiAliasedAlpha).toBe(true)

  const tray = taskBadge('', Buffer.alloc(16 * 16 * 4, 23))
  expect(tray[0]).toBe(23)
  expect(tray.readUInt32LE((12 * 16 + 12) * 4)).toBe(0xff111111)
})
