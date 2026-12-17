/**
 * Synthesized desktop notification audio played from the main process so chimes remain audible
 * while the Electron window is minimized or unfocused.
 */
import { spawn, type ChildProcess } from 'node:child_process'
import { mkdir, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { TaskSoundPreset } from '@deepseek-ai/dsh-client-ui-settings-general/types'

const SAMPLE_RATE = 44_100
const SOUND_REVISION = 1
const LIVE_COOLDOWN_MS = 250
const PLAY_TIMEOUT_MS = 5_000
const WINDOWS_PLAY_COMMAND = '(New-Object System.Media.SoundPlayer $env:DSH_TASK_SOUND_PATH).PlaySync()'

const PRESETS: ReadonlySet<string> = new Set<TaskSoundPreset>(['glass', 'pop', 'tink', 'chime', 'basso'])

/**
 * Validate whether an untrusted value names a built-in playable notification sound preset.
 * @param value - candidate value from IPC or storage.
 * @returns true when the value matches a synthesized preset name.
 */
export function isTaskSoundPreset(value: unknown): value is TaskSoundPreset {
  return typeof value === 'string' && PRESETS.has(value)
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
 * Synthesize mono 16-bit PCM WAV bytes for one notification preset.
 * @param preset - built-in sound preset name.
 * @returns complete RIFF/WAVE binary payload.
 */
export function synthesizeTaskSoundWav(preset: TaskSoundPreset): Buffer {
  const recipe = RECIPES[preset]
  const sampleCount = Math.ceil(recipe.durationSec * SAMPLE_RATE)
  const samples = new Float32Array(sampleCount)
  for (const segment of recipe.segments) {
    const startIndex = Math.floor(segment.startSec * SAMPLE_RATE)
    const length = Math.min(sampleCount - startIndex, Math.ceil(segment.durationSec * SAMPLE_RATE))
    const endHz = segment.endHz ?? segment.startHz
    for (let i = 0; i < length; i++) {
      const localSec = i / SAMPLE_RATE
      const progress = length > 1 ? i / (length - 1) : 1
      // Integrate linear chirp phase so pitch glides remain click-free.
      const basePhase = 2 * Math.PI * (segment.startHz * localSec + 0.5 * (endHz - segment.startHz) * progress * localSec)
      const attack = localSec < segment.attackSec ? 0.5 - 0.5 * Math.cos((Math.PI * localSec) / segment.attackSec) : 1
      const tailFade = length - i < 120 ? (length - i) / 120 : 1
      let sample = 0
      for (const partial of segment.partials) {
        sample += Math.sin(basePhase * partial.ratio) * partial.gain * Math.exp(-partial.decay * localSec)
      }
      samples[startIndex + i] = (samples[startIndex + i] ?? 0) + sample * segment.gain * attack * tailFade
    }
  }
  const dataBytes = sampleCount * 2
  const wav = Buffer.alloc(44 + dataBytes)
  wav.write('RIFF', 0, 'ascii')
  wav.writeUInt32LE(36 + dataBytes, 4)
  wav.write('WAVE', 8, 'ascii')
  wav.write('fmt ', 12, 'ascii')
  wav.writeUInt32LE(16, 16)
  wav.writeUInt16LE(1, 20)
  wav.writeUInt16LE(1, 22)
  wav.writeUInt32LE(SAMPLE_RATE, 24)
  wav.writeUInt32LE(SAMPLE_RATE * 2, 28)
  wav.writeUInt16LE(2, 32)
  wav.writeUInt16LE(16, 34)
  wav.write('data', 36, 'ascii')
  wav.writeUInt32LE(dataBytes, 40)
  for (let i = 0; i < sampleCount; i++) {
    const clamped = Math.max(-1, Math.min(1, samples[i] ?? 0))
    wav.writeInt16LE(Math.round(clamped * 32_767), 44 + i * 2)
  }
  return wav
}

/**
 * Play cached synthesized notification sounds through the host OS audio player.
 * Overlapping requests supersede older playback and enforce a short cooldown for bursts.
 */
export class TaskSoundPlayer {
  private readonly cacheDir: string
  private readonly ready = new Map<TaskSoundPreset, Promise<string>>()
  private active: ChildProcess | undefined
  private lastStartedAt = 0

  /** @param cacheDir - directory storing generated WAV assets. */
  constructor(cacheDir = join(tmpdir(), 'dsh-notification-sounds')) {
    this.cacheDir = cacheDir
  }

  private ensureFile(preset: TaskSoundPreset): Promise<string> {
    const cached = this.ready.get(preset)
    if (cached) return cached
    const path = join(this.cacheDir, `dsh-${preset}-v${SOUND_REVISION}.wav`)
    const task = (async () => {
      await mkdir(this.cacheDir, { recursive: true })
      const wav = synthesizeTaskSoundWav(preset)
      try {
        const info = await stat(path)
        if (info.size === wav.length) return path
      } catch (_missing) {
        // Cache miss; materialize the synthesized WAV below.
      }
      await writeFile(path, wav)
      return path
    })().catch((error) => {
      this.ready.delete(preset)
      throw error
    })
    this.ready.set(preset, task)
    return task
  }

  /**
   * Play one preset asynchronously without blocking IPC handling.
   * @param preset - validated sound preset name.
   * @param bypassCooldown - true for explicit user test/preview triggers.
   */
  play(preset: TaskSoundPreset, bypassCooldown = false): void {
    const now = Date.now()
    if (!bypassCooldown && now - this.lastStartedAt < LIVE_COOLDOWN_MS) return
    this.lastStartedAt = now
    void this.ensureFile(preset).then((file) => {
      this.stop()
      const command = this.commandFor(file)
      if (!command) return
      const child = spawn(command.bin, command.args, {
        env: command.env,
        stdio: 'ignore',
        windowsHide: true,
      })
      this.active = child
      const timeout = setTimeout(() => {
        if (this.active === child) this.stop()
      }, PLAY_TIMEOUT_MS)
      const clear = (): void => {
        clearTimeout(timeout)
        if (this.active === child) this.active = undefined
      }
      child.once('exit', clear)
      child.once('error', () => { clear() })
    }).catch((error) => {
      console.warn('Task notification sound failed', error)
    })
  }

  private commandFor(file: string): { bin: string; args: string[]; env: NodeJS.ProcessEnv } | undefined {
    if (process.platform === 'win32') {
      return {
        bin: 'powershell.exe',
        args: ['-NoProfile', '-NonInteractive', '-Command', WINDOWS_PLAY_COMMAND],
        env: { ...process.env, DSH_TASK_SOUND_PATH: file },
      }
    }
    if (process.platform === 'darwin') {
      return { bin: 'afplay', args: [file], env: process.env }
    }
    if (process.platform === 'linux') {
      return { bin: 'paplay', args: [file], env: process.env }
    }
    return undefined
  }

  /** Stop any currently running audio subprocess. */
  stop(): void {
    const child = this.active
    this.active = undefined
    if (!child) return
    try {
      child.kill()
    } catch (_exited) {
      // Child already exited.
    }
  }
}
