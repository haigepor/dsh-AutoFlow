import { randomUUID } from 'node:crypto'
import { expect, it } from 'vitest'
import { acknowledge, put, restore, type Entry } from '../src/client/task-inbox.ts'
import {
  classifyTaskSoundScenario,
  pickBatchSoundScenario,
  resolveTaskSound,
  resolveTestTaskSound,
  synthesizeTaskSoundPcm,
} from '../src/client/task-sound.ts'

it('defaults to desktop banners enabled with taskbar badge off and background sound, and restores saved choices', () => {
  const state = restore(null)
  expect(state.prefs).toMatchObject({
    badge: 'off',
    banners: true,
    sound: true,
    soundTiming: 'background',
    sounds: { attention: 'glass', completed: 'pop', error: 'basso', update: 'tink' },
  })
  const changed = {
    prefs: { ...state.prefs, badge: 'dot' as const, banners: true, soundTiming: 'always' as const, sounds: { ...state.prefs.sounds, completed: 'chime' as const } },
    entries: [{ id: randomUUID(), source: 'curator' as const, target: 'stale-run', time: 1, unread: true, operation: 'search', outcome: 'completed' }],
  }
  const restored = restore(JSON.stringify(changed))
  expect(restored.prefs).toEqual(changed.prefs)
  // Desktop restart safeguard: restored historical entries never keep stale unread badges.
  expect(restored.entries.map(item => item.unread)).toEqual([false])
  // Legacy saved state without sound fields restores cleanly with default sound settings.
  const legacy = { prefs: { banners: true, private: false, badge: 'number', enabled: state.prefs.enabled }, entries: [] }
  expect(restore(JSON.stringify(legacy)).prefs).toMatchObject({
    banners: true,
    sound: true,
    soundTiming: 'background',
    sounds: { attention: 'glass', completed: 'pop', error: 'basso', update: 'tink' },
  })
})

it('resolves per-scenario notification sounds, timing, priority, and synthesizes valid PCM buffers', () => {
  const { prefs } = restore(null)
  expect(classifyTaskSoundScenario({ source: 'interaction', outcome: 'pending' })).toBe('attention')
  expect(classifyTaskSoundScenario({ source: 'session', outcome: 'completed' })).toBe('completed')
  expect(classifyTaskSoundScenario({ source: 'session', outcome: 'error' })).toBe('error')
  expect(classifyTaskSoundScenario({ source: 'afp', outcome: 'partial' })).toBe('update')
  expect(pickBatchSoundScenario([
    { source: 'session', outcome: 'completed' },
    { source: 'session', outcome: 'error' },
    { source: 'interaction', outcome: 'pending' },
  ])).toBe('attention')
  expect(resolveTaskSound(prefs, 'completed', true)).toBeNull()
  expect(resolveTaskSound(prefs, 'completed', false)).toBe('pop')
  expect(resolveTaskSound({ ...prefs, soundTiming: 'always' }, 'completed', true)).toBe('pop')
  expect(resolveTaskSound({ ...prefs, sound: false }, 'attention', false)).toBeNull()
  expect(resolveTestTaskSound(prefs)).toBe('glass')
  expect(resolveTestTaskSound({ ...prefs, sounds: { ...prefs.sounds, attention: 'none' } })).toBe('pop')
  for (const preset of ['glass', 'pop', 'tink', 'chime', 'basso'] as const) {
    const pcm = synthesizeTaskSoundPcm(preset)
    expect(pcm.length).toBeGreaterThan(4000)
    expect(pcm.some(v => Math.abs(v) > 0.05)).toBe(true)
  }
})

it('coalesces a target, not different batches, and an old read cannot clear a newer version', () => {
  const one: Entry = { id: randomUUID(), source: 'afp', target: 'a', time: 1, unread: true,
    operation: 'download', outcome: 'pending' }
  const two = { ...one, id: randomUUID(), time: 2, target: 'b' }
  const newer = { ...one, id: randomUUID(), time: 3 }
  const before = put(put([], one), two)
  const after = put(before, newer)
  expect(acknowledge(after, new Set([one.id]))).toBe(after)
  expect(after).toEqual([newer, two])
  const read = acknowledge(after, new Set([newer.id]))
  expect(put(read, newer)).toBe(read)
  expect(put(read, one)).toBe(read)
  expect(read.filter(item => item.unread)).toEqual([two])
})
