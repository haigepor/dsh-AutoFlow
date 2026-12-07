/**
 * Display resolution: shipped presets resolve through dictionary keys, and
 * user-authored metadata is never translated.
 */

import { describe, expect, it } from 'vitest'
import { isBuiltInPreset, presetDisplayText } from '../src/display.ts'
import type { BuiltInPresetCopyKey } from '../src/types.ts'

const t = (key: BuiltInPresetCopyKey): string => `t:${key}`

describe('presetDisplayText', () => {
  it('resolves a shipped preset through its dictionary keys', () => {
    expect(presetDisplayText({ id: 'standard' }, t)).toEqual({
      name: 't:presetStandardName',
      description: 't:presetStandardDescription',
    })
  })

  it('keeps user-authored metadata untranslated', () => {
    expect(presetDisplayText({ id: 'mine', name: '我的模式', description: '自述' }, t))
      .toEqual({ name: '我的模式', description: '自述' })
  })

  it('localizes the shipped AFP preset and respects named overrides', () => {
    expect(presetDisplayText({ id: 'afp-curator' }, t)).toEqual({ name: 't:presetAfpName', description: 't:presetAfpDescription' })
    expect(presetDisplayText({ id: 'afp-curator', name: 'My AFP', description: 'Team workflow' }, t))
      .toEqual({ name: 'My AFP', description: 'Team workflow' })
  })

  it.each([
    ['redteam', 'presetRedteamName', 'presetRedteamDescription'],
    ['vc-curator', 'presetVcCuratorName', 'presetVcCuratorDescription'],
    ['vc-wallpaper', 'presetVcWallpaperName', 'presetVcWallpaperDescription'],
  ] as const)('localizes %s only when it publishes no name', (id, name, description) => {
    expect(isBuiltInPreset({ id })).toBe(true)
    expect(presetDisplayText({ id }, t)).toEqual({ name: `t:${name}`, description: `t:${description}` })
    expect(isBuiltInPreset({ id, name: '' })).toBe(false)
    expect(presetDisplayText({ id, name: 'Team preset', description: 'Team workflow' }, t))
      .toEqual({ name: 'Team preset', description: 'Team workflow' })
  })

  it('keeps legacy Visual Curator identities outside the built-in copy map', () => {
    for (const id of ['visual-curator', 'visual-curator-batch-main-v1', 'visual-curator-wallpaper-preparation']) {
      expect(isBuiltInPreset({ id })).toBe(false)
      expect(presetDisplayText({ id }, t)).toEqual({ name: id })
    }
  })

  it('falls back to the id for a preset publishing no metadata', () => {
    // A system id outside the shipped set behaves like authored metadata:
    // there is no dictionary copy to resolve.
    expect(presetDisplayText({ id: 'future' }, t)).toEqual({ name: 'future' })
    expect(presetDisplayText({ id: 'bare' }, t)).toEqual({ name: 'bare' })
  })
})
