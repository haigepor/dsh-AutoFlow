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

/** Notification sources in settings display order. */
export const sources = ['session', 'interaction', 'automation', 'afp', 'curator', 'job'] as const
/** A source with its own notification preference. */
export type Source = typeof sources[number]
/** Local controls for banners, badges, sounds and source visibility. */
export interface Preferences {
  banners: boolean
  private: boolean
  badge: TaskAttention['badge']
  sound: boolean
  soundTiming: TaskSoundTiming
  sounds: TaskSoundMap
  enabled: Record<Source, boolean>
}

/** Initial preferences for a new inbox. */
export const defaults: Preferences = {
  banners: true,
  private: false,
  badge: 'number',
  sound: true,
  soundTiming: DEFAULT_TASK_SOUND_TIMING,
  sounds: { ...DEFAULT_TASK_SOUNDS },
  enabled: { session: true, interaction: true, automation: true, afp: true, curator: true, job: false },
}

/** A task notice with the local unread state of its latest version. */
export interface Entry extends Omit<TaskNotice, 'source'> {
  source: Source
  unread: boolean
}

/**
 * Group updates to the same target under one unread marker.
 * @param entry - committed result or pending interaction.
 * @returns its stable unread bucket.
 */
export function bucket(entry: Pick<Entry, 'source' | 'target' | 'turn'>): string {
  return (entry.turn === undefined ? entry.source : 'turn') + ':' + entry.target
}

/**
 * Update the inbox, keeping at most 200 entries.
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

/**
 * Mark only the viewed versions as read, preserving newer updates.
 * @param entries - latest versions.
 * @param ids - actually viewed versions.
 * @returns remaining state.
 */
export function acknowledge(entries: Entry[], ids: ReadonlySet<string>): Entry[] {
  if (!entries.some(item => item.unread && ids.has(item.id))) return entries
  return entries.map(item => ids.has(item.id) ? { ...item, unread: false } : item)
}

interface Saved { prefs: Preferences; entries: Entry[] }

interface RawSavedPrefs {
  banners?: unknown
  private?: unknown
  badge?: unknown
  enabled?: unknown
  sound?: unknown
  soundTiming?: unknown
  sounds?: unknown
}

interface RawSaved {
  prefs?: RawSavedPrefs
  entries?: unknown
}

function isSavedEntry(item: unknown): item is Entry {
  if (!item || typeof item !== 'object') return false
  const row = item as Record<string, unknown>
  return typeof row.source === 'string' && sources.includes(row.source as Source)
    && typeof row.id === 'string' && /^[0-9a-f-]{36}$/.test(row.id) && typeof row.target === 'string'
    && typeof row.operation === 'string' && typeof row.outcome === 'string'
    && typeof row.unread === 'boolean' && typeof row.time === 'number' && Number.isFinite(row.time)
    && (row.sessionId === undefined || typeof row.sessionId === 'string')
    && (row.turn === undefined || (typeof row.turn === 'number' && Number.isSafeInteger(row.turn)))
    && [row.completed, row.failed, row.pending].every(n => n === undefined || (typeof n === 'number' && Number.isSafeInteger(n)))
}

/**
 * Read saved notification state or initialize an empty inbox when no data exists.
 * @param value - serialized local desktop state.
 * @returns validated notification preferences and results.
 */
export function restore(value: string | null): Saved {
  if (!value) return { prefs: defaults, entries: [] }
  const parsed: unknown = JSON.parse(value)
  if (!parsed || typeof parsed !== 'object') throw new Error('Invalid task inbox')
  const { prefs, entries } = parsed as RawSaved
  const enabledMap = prefs?.enabled && typeof prefs.enabled === 'object' ? prefs.enabled as Record<string, unknown> : undefined
  const soundsMap = prefs?.sounds && typeof prefs.sounds === 'object' ? prefs.sounds as Record<string, unknown> : undefined
  if (!prefs || typeof prefs !== 'object'
    || typeof prefs.banners !== 'boolean' || typeof prefs.private !== 'boolean'
    || (prefs.badge !== 'number' && prefs.badge !== 'dot' && prefs.badge !== 'off')
    || !enabledMap || !sources.every(key => typeof enabledMap[key] === 'boolean')
    || (prefs.sound !== undefined && typeof prefs.sound !== 'boolean')
    || (prefs.soundTiming !== undefined && !isTaskSoundTiming(prefs.soundTiming))
    || (prefs.sounds !== undefined && (!soundsMap
      || !TASK_SOUND_SCENARIOS.every(scenario => soundsMap[scenario] === undefined || isTaskSoundChoice(soundsMap[scenario]))))
    || !Array.isArray(entries) || !entries.every(isSavedEntry)) {
    throw new Error('Invalid task inbox')
  }
  const enabled = Object.fromEntries(sources.map(key => [key, Boolean(enabledMap[key])])) as Record<Source, boolean>
  const normalizedPrefs: Preferences = {
    banners: prefs.banners,
    private: prefs.private,
    badge: prefs.badge,
    enabled,
    sound: prefs.sound ?? defaults.sound,
    soundTiming: prefs.soundTiming ?? defaults.soundTiming,
    sounds: normalizeTaskSounds(soundsMap),
  }
  return {
    prefs: normalizedPrefs,
    entries: entries
      .filter(item => item.source !== 'interaction')
      .map(item => (item.unread ? { ...item, unread: false } : item)),
  }
}
