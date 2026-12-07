import type { UpdateInfo } from 'electron-updater'
import { parse } from 'semver'
import { expect, it, vi } from 'vitest'
import { installDesktopVersionComparison } from '../src/updates/electron-updater/version.ts'

it.each(['eligible', 'unsupported', 'outside-rollout'] as const)('keeps native eligibility checks for a dated upgrade: %s', async (mode) => {
  const currentVersion = parse('0.2.3-alpha.3.20261206091500')!
  const isUpdateSupported = vi.fn(() => mode !== 'unsupported')
  const isUserWithinRollout = vi.fn(async () => mode !== 'outside-rollout')
  const updater = { currentVersion, isUpdateSupported, isUserWithinRollout, allowDowngrade: false }
  installDesktopVersionComparison(updater)
  const check = Reflect.get(updater, 'isUpdateAvailable') as (info: UpdateInfo) => Promise<boolean>
  const info: UpdateInfo = {
    version: '0.2.3-alpha.3.20261207.1', files: [],
    // oxlint-disable-next-line typescript/no-deprecated -- UpdateInfo still requires its legacy feed fields.
    path: 'payload.exe', sha512: 'fixture',
    releaseDate: '2026-12-07T00:00:00Z',
  }
  expect(await check(info)).toBe(mode === 'eligible')
  expect(isUpdateSupported).toHaveBeenCalledWith(info)
  expect(isUserWithinRollout).toHaveBeenCalledTimes(mode === 'unsupported' ? 0 : 1)
  expect(info.version).toBe('0.2.3-alpha.3.20261207.1')
  expect(updater.currentVersion).toBe(currentVersion)
  expect(updater.allowDowngrade).toBe(false)
  expect(await check({ ...info, version: '0.2.3-alpha.3.20261205.99' })).toBe(false)
  expect(isUpdateSupported).toHaveBeenCalledTimes(1)
})
