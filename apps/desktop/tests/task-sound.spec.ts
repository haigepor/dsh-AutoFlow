import { expect, it } from 'vitest'
import { isTaskSoundPreset, synthesizeTaskSoundWav } from '../src/task-sound.ts'

it('validates sound presets and synthesizes distinct 16-bit mono WAV payloads', () => {
  expect(isTaskSoundPreset('glass')).toBe(true)
  expect(isTaskSoundPreset('none')).toBe(false)
  expect(isTaskSoundPreset('../evil.wav')).toBe(false)

  const digests = new Set<string>()
  for (const preset of ['glass', 'pop', 'tink', 'chime', 'basso'] as const) {
    const wav = synthesizeTaskSoundWav(preset)
    expect(wav.subarray(0, 4).toString('ascii')).toBe('RIFF')
    expect(wav.subarray(8, 12).toString('ascii')).toBe('WAVE')
    expect(wav.readUInt16LE(22)).toBe(1)
    expect(wav.readUInt32LE(24)).toBe(44_100)
    expect(wav.readUInt16LE(34)).toBe(16)
    expect(wav.length).toBe(44 + wav.readUInt32LE(40))
    digests.add(wav.toString('hex'))
  }
  expect(digests.size).toBe(5)
})
