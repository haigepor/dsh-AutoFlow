/** Unread state belongs to a result, not to its transient banner. */
import type { TaskNotice } from '@deepseek-ai/dsh-client-ui-session-status/client'
import type { TaskAttention, TaskSoundTiming } from '../types.ts'
import {
  DEFAULT_TASK_SOUND_TIMING,
  DEFAULT_TASK_SOUNDS,
  isTaskSoundChoice,
  isTaskSoundTiming,
  normalizeTaskSounds,
  TASK_SOUND_SCENARIOS,
  type TaskSoundMap,
} from './task-sound.ts'

export const sources = ['session', 'interaction', 'automation', 'afp', 'curator', 'job'] as const
export type Source = typeof sources[number]
export interface Preferences {
  banners: boolean
  private: boolean
  badge: TaskAttention['badge']
  sound: boolean
  soundTiming: TaskSoundTiming
  sounds: TaskSoundMap
  enabled: Record<Source, boolean>
}

export const defaults: Preferences = {
  banners: false,
  private: false,
  badge: 'number',
  sound: true,
  soundTiming: DEFAULT_TASK_SOUND_TIMING,
  sounds: { ...DEFAULT_TASK_SOUNDS },
  enabled: { session: true, interaction: true, automation: true, afp: true, curator: true, job: false },
}

export interface Entry extends Omit<TaskNotice, 'source'> {
  source: Source
  unread: boolean
}

/** @param entry - committed result or pending interaction. @returns its stable unread bucket. */
export function bucket(entry: Pick<Entry, 'source' | 'target' | 'turn'>): string {
  return (entry.turn === undefined ? entry.source : 'turn') + ':' + entry.target
}

/**
 * @param entries - newest first.
 * @param next - incoming version.
 * @returns a replacement list; repeats and older snapshots preserve the original identity and read state.
 */
export function put(entries: Entry[], next: Entry): Entry[] {
  const key = bucket(next)
  const previous = entries.find(item => bucket(item) === key)
  if (previous && (previous.id === next.id || previous.time > next.time
    || (previous.turn !== undefined && next.turn !== undefined && previous.turn >= next.turn))) return entries
  return [next, ...entries.filter(item => item !== previous)].slice(0, 200)
}

/** @param entries - latest versions. @param ids - actually viewed versions. @returns remaining state. */
export function acknowledge(entries: Entry[], ids: ReadonlySet<string>): Entry[] {
  if (!entries.some(item => item.unread && ids.has(item.id))) return entries
  return entries.map(item => ids.has(item.id) ? { ...item, unread: false } : item)
}

interface Saved { prefs: Preferences; entries: Entry[] }

/** @param value - serialized local desktop state. @returns validated notification preferences and results. */
export function restore(value: string | null): Saved {
  if (!value) return { prefs: defaults, entries: [] }
  const saved: Saved = JSON.parse(value)
  const { prefs, entries } = saved
  if (typeof prefs.banners !== 'boolean' || typeof prefs.private !== 'boolean'
    || !['number', 'dot', 'off'].includes(prefs.badge) || !sources.every(key => typeof prefs.enabled[key] === 'boolean')
    || (prefs.sound !== undefined && typeof prefs.sound !== 'boolean')
    || (prefs.soundTiming !== undefined && !isTaskSoundTiming(prefs.soundTiming))
    || (prefs.sounds !== undefined && (!prefs.sounds || typeof prefs.sounds !== 'object'
      || !TASK_SOUND_SCENARIOS.every(scenario => prefs.sounds[scenario] === undefined || isTaskSoundChoice(prefs.sounds[scenario]))))
    || !Array.isArray(entries) || !entries.every(item => sources.includes(item.source)
      && typeof item.id === 'string' && /^[0-9a-f-]{36}$/.test(item.id) && typeof item.target === 'string'
      && typeof item.operation === 'string' && typeof item.outcome === 'string'
      && typeof item.unread === 'boolean' && Number.isFinite(item.time)
      && (item.sessionId === undefined || typeof item.sessionId === 'string')
      && (item.turn === undefined || Number.isSafeInteger(item.turn))
      && [item.completed, item.failed, item.pending].every(n => n === undefined || Number.isSafeInteger(n)))) {
    throw new Error('Invalid task inbox')
  }
  const normalizedPrefs: Preferences = {
    ...prefs,
    sound: prefs.sound ?? defaults.sound,
    soundTiming: prefs.soundTiming ?? defaults.soundTiming,
    sounds: normalizeTaskSounds(prefs.sounds),
  }
  return { prefs: normalizedPrefs, entries: entries.filter(item => item.source !== 'interaction') }
}
