/**
 * Pure-TypeScript notification sound synthesis, scenario selection, and Web Audio API playback.
 * Acoustic recipes mirror `apps/desktop/src/task-sound.ts` so desktop background chimes and
 * in-app previews sound identical without shipping binary audio assets.
 */
import type {
  TaskSoundChoice,
  TaskSoundPreset,
  TaskSoundScenario,
  TaskSoundTiming,
} from '../types.ts'

export const TASK_SOUND_SCENARIOS = ['attention', 'completed', 'error', 'update'] as const
export const TASK_SOUND_PRESETS = ['glass', 'pop', 'tink', 'chime', 'basso'] as const
export const TASK_SOUND_CHOICES = ['none', ...TASK_SOUND_PRESETS] as const
export const TASK_SOUND_TIMINGS = ['background', 'always'] as const

export type TaskSoundMap = Record<TaskSoundScenario, TaskSoundChoice>

export const DEFAULT_TASK_SOUNDS: Readonly<TaskSoundMap> = {
  attention: 'glass',
  completed: 'pop',
  error: 'basso',
  update: 'tink',
}

export const DEFAULT_TASK_SOUND_TIMING: TaskSoundTiming = 'background'
export const TASK_SOUND_SAMPLE_RATE = 44_100

const ERROR_OUTCOMES = new Set(['error', 'failed', 'blocked', 'max-tokens', 'budget-exhausted', 'source-exhausted'])
const SCENARIO_PRIORITY: Record<TaskSoundScenario, number> = {
  attention: 3,
  error: 2,
  update: 1,
  completed: 0,
}

/** @param value - candidate value. @returns true when value is a playable sound preset. */
export function isTaskSoundPreset(value: unknown): value is TaskSoundPreset {
  return typeof value === 'string' && (TASK_SOUND_PRESETS as readonly string[]).includes(value)
}

/** @param value - candidate value. @returns true when value is a preset or `none`. */
export function isTaskSoundChoice(value: unknown): value is TaskSoundChoice {
  return value === 'none' || isTaskSoundPreset(value)
}

/** @param value - candidate value. @returns true when value is `background` or `always`. */
export function isTaskSoundTiming(value: unknown): value is TaskSoundTiming {
  return typeof value === 'string' && (TASK_SOUND_TIMINGS as readonly string[]).includes(value)
}

/**
 * Normalize stored per-scenario sound selections against defaults so older saved preferences
 * remain valid after upgrades.
 * @param raw - untrusted stored record.
 * @returns complete validated sound map.
 */
export function normalizeTaskSounds(raw: unknown): TaskSoundMap {
  const result: TaskSoundMap = { ...DEFAULT_TASK_SOUNDS }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return result
  const record = raw as Record<string, unknown>
  for (const scenario of TASK_SOUND_SCENARIOS) {
    const candidate = record[scenario]
    if (isTaskSoundChoice(candidate)) result[scenario] = candidate
  }
  return result
}

/**
 * Map a task notification entry to its semantic sound scenario.
 * @param entry - entry source and outcome.
 * @returns sound scenario key.
 */
export function classifyTaskSoundScenario(entry: { readonly source: string; readonly outcome: string }): TaskSoundScenario {
  if (entry.source === 'interaction') return 'attention'
  if (entry.outcome === 'completed') return 'completed'
  if (ERROR_OUTCOMES.has(entry.outcome)) return 'error'
  return 'update'
}

/**
 * Pick the highest-priority scenario from a coalesced notification batch.
 * @param entries - non-empty notification batch.
 * @returns dominant scenario (`attention` > `error` > `update` > `completed`).
 */
export function pickBatchSoundScenario(entries: readonly { readonly source: string; readonly outcome: string }[]): TaskSoundScenario {
  let chosen: TaskSoundScenario = 'completed'
  for (const entry of entries) {
    const candidate = classifyTaskSoundScenario(entry)
    if (SCENARIO_PRIORITY[candidate] > SCENARIO_PRIORITY[chosen]) chosen = candidate
  }
  return chosen
}

export interface TaskSoundSettings {
  readonly sound: boolean
  readonly soundTiming: TaskSoundTiming
  readonly sounds: Readonly<TaskSoundMap>
}

/**
 * Resolve which playable sound preset should fire for a scenario, or `null` when silent.
 * @param settings - current sound preferences.
 * @param scenario - notification scenario.
 * @param focused - whether the application window is currently visible and focused.
 * @returns preset to play, or `null`.
 */
export function resolveTaskSound(
  settings: TaskSoundSettings,
  scenario: TaskSoundScenario,
  focused: boolean,
): TaskSoundPreset | null {
  if (!settings.sound) return null
  if (settings.soundTiming === 'background' && focused) return null
  const choice = settings.sounds[scenario]
  return isTaskSoundPreset(choice) ? choice : null
}

/**
 * Pick the sound preset for the Settings test notification button.
 * @param settings - current sound preferences.
 * @returns the `attention` preset, or the first unmuted scenario preset, or `null`.
 */
export function resolveTestTaskSound(settings: TaskSoundSettings): TaskSoundPreset | null {
  if (!settings.sound) return null
  for (const scenario of TASK_SOUND_SCENARIOS) {
    const choice = settings.sounds[scenario]
    if (isTaskSoundPreset(choice)) return choice
  }
  return null
}

interface ToneSegment {
  readonly startSec: number
  readonly durationSec: number
  readonly startHz: number
  readonly endHz?: number
  readonly partials: readonly { readonly ratio: number; readonly gain: number; readonly decay: number }[]
  readonly attackSec: number
  readonly gain: number
}

const RECIPES: Record<TaskSoundPreset, { readonly durationSec: number; readonly segments: readonly ToneSegment[] }> = {
  glass: {
    durationSec: 0.32,
    segments: [
      {
        startSec: 0,
        durationSec: 0.16,
        startHz: 1318.51,
        attackSec: 0.004,
        gain: 0.24,
        partials: [
          { ratio: 1, gain: 1, decay: 16 },
          { ratio: 2, gain: 0.28, decay: 26 },
          { ratio: 3.01, gain: 0.1, decay: 38 },
        ],
      },
      {
        startSec: 0.075,
        durationSec: 0.245,
        startHz: 1975.53,
        attackSec: 0.004,
        gain: 0.22,
        partials: [
          { ratio: 1, gain: 1, decay: 13 },
          { ratio: 2, gain: 0.22, decay: 24 },
          { ratio: 3.02, gain: 0.08, decay: 36 },
        ],
      },
    ],
  },
  pop: {
    durationSec: 0.15,
    segments: [
      {
        startSec: 0,
        durationSec: 0.15,
        startHz: 430,
        endHz: 820,
        attackSec: 0.003,
        gain: 0.28,
        partials: [
          { ratio: 1, gain: 1, decay: 28 },
          { ratio: 2, gain: 0.18, decay: 44 },
        ],
      },
    ],
  },
  tink: {
    durationSec: 0.21,
    segments: [
      {
        startSec: 0,
        durationSec: 0.21,
        startHz: 1760,
        attackSec: 0.002,
        gain: 0.22,
        partials: [
          { ratio: 1, gain: 1, decay: 22 },
          { ratio: 2.756, gain: 0.24, decay: 34 },
          { ratio: 5.4, gain: 0.06, decay: 52 },
        ],
      },
    ],
  },
  chime: {
    durationSec: 0.34,
    segments: [
      {
        startSec: 0,
        durationSec: 0.21,
        startHz: 1046.5,
        attackSec: 0.005,
        gain: 0.23,
        partials: [
          { ratio: 1, gain: 1, decay: 14 },
          { ratio: 2, gain: 0.2, decay: 22 },
        ],
      },
      {
        startSec: 0.095,
        durationSec: 0.245,
        startHz: 1318.51,
        attackSec: 0.005,
        gain: 0.23,
        partials: [
          { ratio: 1, gain: 1, decay: 12 },
          { ratio: 2, gain: 0.18, decay: 20 },
        ],
      },
    ],
  },
  basso: {
    durationSec: 0.29,
    segments: [
      {
        startSec: 0,
        durationSec: 0.13,
        startHz: 196,
        attackSec: 0.006,
        gain: 0.3,
        partials: [
          { ratio: 1, gain: 1, decay: 18 },
          { ratio: 2, gain: 0.32, decay: 26 },
          { ratio: 3, gain: 0.08, decay: 34 },
        ],
      },
      {
        startSec: 0.115,
        durationSec: 0.175,
        startHz: 174.61,
        attackSec: 0.006,
        gain: 0.3,
        partials: [
          { ratio: 1, gain: 1, decay: 15 },
          { ratio: 2, gain: 0.28, decay: 24 },
          { ratio: 3, gain: 0.06, decay: 32 },
        ],
      },
    ],
  },
}

/**
 * Synthesize normalized mono PCM samples in `[-1, 1]` for Web Audio playback.
 * @param preset - built-in sound preset name.
 * @param sampleRate - PCM sample rate in Hz.
 * @returns synthesized float32 mono buffer.
 */
export function synthesizeTaskSoundPcm(preset: TaskSoundPreset, sampleRate = TASK_SOUND_SAMPLE_RATE): Float32Array {
  const recipe = RECIPES[preset]
  const sampleCount = Math.ceil(recipe.durationSec * sampleRate)
  const samples = new Float32Array(sampleCount)
  for (const segment of recipe.segments) {
    const startIndex = Math.floor(segment.startSec * sampleRate)
    const length = Math.min(sampleCount - startIndex, Math.ceil(segment.durationSec * sampleRate))
    const endHz = segment.endHz ?? segment.startHz
    for (let i = 0; i < length; i++) {
      const localSec = i / sampleRate
      const progress = length > 1 ? i / (length - 1) : 1
      const basePhase = 2 * Math.PI * (segment.startHz * localSec + 0.5 * (endHz - segment.startHz) * progress * localSec)
      const attack = localSec < segment.attackSec ? 0.5 - 0.5 * Math.cos((Math.PI * localSec) / segment.attackSec) : 1
      const tailFade = length - i < 120 ? (length - i) / 120 : 1
      let sample = 0
      for (const partial of segment.partials) {
        sample += Math.sin(basePhase * partial.ratio) * partial.gain * Math.exp(-partial.decay * localSec)
      }
      const existing = samples[startIndex + i] ?? 0
      samples[startIndex + i] = Math.max(-1, Math.min(1, existing + sample * segment.gain * attack * tailFade))
    }
  }
  return samples
}

type WebkitAudioWindow = Window & { webkitAudioContext?: typeof AudioContext }

let sharedContext: AudioContext | null = null
let activeSource: AudioBufferSourceNode | null = null
const bufferCache = new Map<TaskSoundPreset, AudioBuffer>()

function getAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null
  if (sharedContext && sharedContext.state !== 'closed') return sharedContext
  const Ctor = window.AudioContext ?? (window as WebkitAudioWindow).webkitAudioContext
  if (!Ctor) return null
  try {
    sharedContext = new Ctor()
    return sharedContext
  } catch (_unsupported) {
    return null
  }
}

function getAudioBuffer(context: AudioContext, preset: TaskSoundPreset): AudioBuffer {
  const cached = bufferCache.get(preset)
  if (cached && cached.sampleRate === TASK_SOUND_SAMPLE_RATE) return cached
  const samples = synthesizeTaskSoundPcm(preset, TASK_SOUND_SAMPLE_RATE)
  const buffer = context.createBuffer(1, samples.length, TASK_SOUND_SAMPLE_RATE)
  buffer.copyToChannel(samples as Float32Array<ArrayBuffer>, 0)
  bufferCache.set(preset, buffer)
  return buffer
}

/** Stop any active Web Audio notification preview or alert. */
export function stopWebTaskSound(): void {
  if (!activeSource) return
  const previous = activeSource
  activeSource = null
  try {
    previous.stop()
  } catch (_alreadyStopped) {
    // Source already finished.
  }
  previous.disconnect()
}

/**
 * Play one built-in notification sound through the Web Audio API.
 * @param choice - preset name or `none`.
 * @returns true when playback completed or was superseded, false when muted or unavailable.
 */
export async function playWebTaskSound(choice: TaskSoundChoice): Promise<boolean> {
  if (!isTaskSoundPreset(choice)) {
    stopWebTaskSound()
    return false
  }
  const context = getAudioContext()
  if (!context) return false
  try {
    if (context.state === 'suspended') await context.resume()
  } catch (_blocked) {
    return false
  }
  stopWebTaskSound()
  const source = context.createBufferSource()
  source.buffer = getAudioBuffer(context, choice)
  source.connect(context.destination)
  activeSource = source
  return new Promise<boolean>((resolve) => {
    let settled = false
    const finish = (): void => {
      if (settled) return
      settled = true
      if (activeSource === source) activeSource = null
      source.disconnect()
      resolve(true)
    }
    source.onended = finish
    try {
      source.start()
    } catch (_startError) {
      if (activeSource === source) activeSource = null
      source.disconnect()
      resolve(false)
    }
  })
}
