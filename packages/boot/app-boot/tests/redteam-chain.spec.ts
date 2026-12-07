import { describe, expect, it, onTestFinished } from 'vitest'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { composeEntries, initProfile, loadOverlayPatches, readProfilePatches, PROFILE_PATCH_FILENAME } from '../src/index.ts'
import { REDTEAM_PRESET_ID, redTeamChainPatch } from '../src/redteam-chain.ts'

const INSTALL_ANCHOR = fileURLToPath(new URL('../../../../apps/cli/package.json', import.meta.url))

interface PresetConfig {
  id: string
  plugins: { id: string; name: string; disabled?: boolean }[]
}

describe('red team chain patch', () => {
  it('returns the declaration the Web bundle owns instead of restating it', () => {
    const rows = redTeamChainPatch(INSTALL_ANCHOR).insert!
    expect(rows).toHaveLength(1)
    const [preset] = rows
    expect(preset!.id).toBe('preset-redteam')
    expect(preset!.name).toBe('@deepseek-ai/dsh-agent-preset')
    expect((preset!.config as PresetConfig).id).toBe(REDTEAM_PRESET_ID)
  })

  it('carries the preset the bundle patch declares, row for row', () => {
    const [chainRow] = redTeamChainPatch(INSTALL_ANCHOR).insert!
    const bundleDir = fileURLToPath(new URL('../../../../packages/bundle/web-app/', import.meta.url))
    // Reading the shipped file directly is what this module does, so a drift
    // between the chain and the bundle cannot survive this assertion.
    const [bundleRow] = loadOverlayPatches('test', join(bundleDir, 'presets', 'redteam.patch.yml'))
      .flatMap(patch => patch.insert ?? [])
    expect(chainRow).toEqual(bundleRow)
  })

  it('reads nothing and inserts nothing when a bundle layer declared the preset', () => {
    // A path that cannot exist proves the early return happens before any
    // resolution: a bundled profile launch never touches the installation.
    expect(redTeamChainPatch('/nonexistent/package.json', false)).toEqual({ insert: [] })
  })
})

describe('red-team profile composition', () => {
  function profileDirectory(bundles: string[]): string {
    const home = mkdtempSync(join(tmpdir(), 'dsh-redteam-profile-'))
    onTestFinished(() => { rmSync(home, { recursive: true, force: true }) })
    const dir = join(home, 'profiles', 'web')
    initProfile(dir, bundles)
    return dir
  }

  it.each(['standard', 'redteam'] as const)('keeps one bundled preset with the %s chain', (chain) => {
    const bundles = ['@deepseek-ai/dsh-web-app']
    const dir = profileDirectory(bundles)
    const patches = readProfilePatches('test', {
      name: 'web', dir, patchPath: join(dir, PROFILE_PATCH_FILENAME), installAnchor: INSTALL_ANCHOR,
      home: dir, cwd: dir, startedBundles: bundles, overlayPaths: [], telemetryDisabledEnv: undefined, chain,
    })
    const entries = composeEntries([patches])
    expect(entries.filter(row => row.id === 'preset-redteam')).toHaveLength(1)
    // The legacy permission row never comes back, and the deprecated plugin row
    // stays out of every composition this repository ships.
    expect(entries.some(row => row.id === 'redteam-chain-permission')).toBe(false)
    expect(entries.some(row => row.name === 'dsh-plugin-redteam-chain')).toBe(false)
  })

  it('supplies the preset to a profile no bundle layer composes one for', () => {
    const bundles = ['@deepseek-ai/dsh-base']
    const dir = profileDirectory(bundles)
    const compose = (chain: 'standard' | 'redteam') => composeEntries([readProfilePatches('test', {
      name: 'headless', dir, patchPath: join(dir, PROFILE_PATCH_FILENAME), installAnchor: INSTALL_ANCHOR,
      home: dir, cwd: dir, startedBundles: bundles, overlayPaths: [], telemetryDisabledEnv: undefined, chain,
    })])
    expect(compose('standard').some(row => row.id === 'preset-redteam')).toBe(false)
    expect(compose('redteam').filter(row => row.id === 'preset-redteam')).toHaveLength(1)
  })
})
