import { expect, it } from 'vitest'
import { taskBadge } from '../src/task-badge.ts'

it('draws distinct task counts within the Windows overlay and keeps the underlying tray icon outside the dot', () => {
  const counts = new Set<string>()
  for (let i = 1; i <= 100; i++) {
    const bitmap = taskBadge(i === 100 ? '99+' : String(i))
    expect(bitmap.length).toBe(16 * 16 * 4)
    expect(bitmap.readUInt32LE(0)).toBe(0)
    counts.add(bitmap.toString('hex'))
  }
  expect(counts.size).toBe(100)
  const one = taskBadge('1')
  expect(one.readUInt32LE((8 * 16 + 8) * 4)).toBe(0xffffffff)
  expect(one.readUInt32LE((4 * 16 + 4) * 4)).toBe(0xff111111)
  const tray = taskBadge('', Buffer.alloc(16 * 16 * 4, 23))
  expect(tray[0]).toBe(23)
  expect(tray.readUInt32LE((12 * 16 + 12) * 4)).toBe(0xff111111)
})
