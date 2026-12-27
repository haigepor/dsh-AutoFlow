import { afterEach, expect, it, vi } from 'vitest'
import { DesktopMandatoryUpdatePolicy, resolveDesktopPolicyConfig, type DesktopPolicyState } from '../src/mandatory-update-policy.ts'
import { parseDesktopStaticUpdatePolicy } from '../src/static-update-policy.ts'
import { resolveDesktopAutoUpdateConfig, resolveDesktopUploadConfig } from '@deepseek-ai/dsh-desktop-publisher/desktop-auto-update-environment.mjs'
import { resolveDesktopPolicyEnvironment } from '../scripts/desktop-policy-environment.mjs'
import { validateDesktopPackageEnvironment } from '../scripts/desktop-package-environment.mjs'

const pages = 'https://owner.github.io/repository/desktop/unsigned/'
const environment = { DSH_DESKTOP_APP_ID: 'com.example.desktop', DSH_DESKTOP_UPDATE_PROVIDER: 'github',
  DSH_DESKTOP_GITHUB_REPOSITORY: 'owner/repository', DSH_DESKTOP_GITHUB_PAGES_URL: pages,
  DSH_DESKTOP_UNSIGNED_UPDATES: '1', DSH_DESKTOP_MANDATORY_UPDATE_SOURCE: 'static-json',
  DSH_DESKTOP_MANDATORY_UPDATE_URL: `${pages}policy.json` }
const manifest = { schemaVersion: 1, channel: 'nightly', targets: { 'win-x64': {
  latestVersion: '1.3.0', minimumSupportedVersion: '1.2.0',
  downloadPage: 'https://github.com/owner/repository/releases/tag/desktop-v1.3.0' } } }
const policies: DesktopMandatoryUpdatePolicy[] = []
afterEach(async () => { await Promise.all(policies.splice(0).map(policy => policy.dispose())) })

function fixture(version: string, platform: 'win32' | 'darwin' | 'linux' = 'win32', arch: 'x64' | 'arm64' = 'x64') {
  const request = vi.fn<typeof fetch>().mockResolvedValue(Response.json(manifest))
  const policy = new DesktopMandatoryUpdatePolicy(resolveDesktopPolicyConfig(resolveDesktopPolicyEnvironment(environment))!,
    { platform, arch, bundledDshVersion: '0.2.0', channel: 'nightly' }, () => {}, request,
    () => ({ version, locale: 'zh-CN', timezoneOffsetSeconds: 28800 }))
  policies.push(policy)
  return { policy, request }
}

it.each([['1.1.9', true], ['1.2.0', false], ['1.2.8', false], ['1.4.0', false], ['1.2.0-rc.1', true]])(
  'uses the minimum threshold for installed version %s', async (version, blocking) => {
    const { policy, request } = fixture(version)
    expect((await policy.check('launch')).blocking).toBe(blocking)
    expect(request.mock.calls[0]![0]).toEqual(new URL(`${pages}policy.json`))
    expect(request.mock.calls[0]![1]).toMatchObject({ credentials: 'omit', redirect: 'error', cache: 'no-store' })
    expect(request.mock.calls[0]![1]?.headers).toBeUndefined()
  })

it.each([
  ['win32', 'arm64', 'win-arm64'], ['linux', 'x64', 'linux-x64'], ['darwin', 'arm64', 'mac-arm64'],
] as const)('requires an exact platform policy for %s %s', async (platform, arch, target) => {
  const { policy, request } = fixture('1.1.0', platform, arch)
  const windows = manifest.targets['win-x64']
  const other = { 'win-x64': windows, 'mac-x64': windows }
  request.mockResolvedValueOnce(Response.json({ ...manifest, targets: other }))
  expect(await policy.check('launch')).toMatchObject({ blocking: false, error: 'unavailable' })
  request.mockResolvedValueOnce(Response.json({ ...manifest, targets: { ...other, [target]: windows } }))
  expect((await policy.check('manual', true)).blocking).toBe(true)
})

it('uses calendar ordering for legacy timestamp minimum-version checks', async () => {
  const { policy, request } = fixture('0.2.3-alpha.3.20261206091500')
  request.mockResolvedValue(Response.json({ ...manifest, targets: { 'win-x64': {
    ...manifest.targets['win-x64'], latestVersion: '0.2.3-alpha.3.20261207.2', minimumSupportedVersion: '0.2.3-alpha.3.20261207.1',
  } } }))
  expect((await policy.check('manual')).blocking).toBe(true)
  expect(() => parseDesktopStaticUpdatePolicy({ ...manifest, targets: { 'win-x64': {
    ...manifest.targets['win-x64'], latestVersion: '0.2.3-alpha.3.20261206091500', minimumSupportedVersion: '0.2.3-alpha.3.20261207.1',
  } } })).toThrow('minimum version exceeds latest')
})

it('retains a known block on malformed, missing-target, disallowed-page, or HTTP failure responses', async () => {
  const { policy, request } = fixture('1.1.0')
  await policy.check('launch')
  for (const body of [{ ...manifest, targets: {} }, { ...manifest, targets: { 'mac-x64': manifest.targets['win-x64'] } },
    { ...manifest, targets: { 'win-x64': { ...manifest.targets['win-x64'], downloadPage: 'https://evil.example.com' } } }]) {
    request.mockResolvedValueOnce(Response.json(body))
    expect(await policy.check('manual', true)).toMatchObject({ blocking: true, error: 'unavailable' })
  }
  request.mockResolvedValueOnce(Response.json(manifest, { status: 500 }))
  expect(await policy.check('manual', true)).toMatchObject({ blocking: true, error: 'unavailable' })
  request.mockResolvedValueOnce(Response.json({ ...manifest, targets: { 'win-x64': {
    ...manifest.targets['win-x64'], minimumSupportedVersion: '1.0.0' } } }))
  expect(await policy.check('manual', true)).toEqual({ blocking: false, checking: false })
})

it.each([{ latestVersion: 'invalid' }, { minimumSupportedVersion: '2.0.0' }, { minimumSupportedVersion: '1.0.0+1' },
  { downloadPage: 'http://example.com' }, { downloadPage: 'https://user:pass@example.com' }, { title: 1 }])(
  'rejects malformed static policy fields %j', (change) => {
    expect(() => parseDesktopStaticUpdatePolicy({ ...manifest, targets: { 'win-x64': { ...manifest.targets['win-x64'], ...change } } })).toThrow()
  })

it('selects an independent stable policy and rejects a policy for another channel', async () => {
  const request = vi.fn<typeof fetch>().mockResolvedValue(Response.json({ ...manifest, channel: 'stable' }))
  const policy = new DesktopMandatoryUpdatePolicy(resolveDesktopPolicyConfig(resolveDesktopPolicyEnvironment(environment))!,
    { platform: 'win32', arch: 'x64', bundledDshVersion: '0.2.0', channel: 'stable' }, () => {}, request,
    () => ({ version: '1.2.0', locale: 'zh-CN', timezoneOffsetSeconds: 28800 }))
  policies.push(policy)
  expect(await policy.check('launch')).toEqual({ blocking: false, checking: false })
  expect(request.mock.calls[0]![0]).toEqual(new URL(`${pages}policy-stable.json`))
  request.mockResolvedValueOnce(Response.json(manifest))
  expect(await policy.check('manual', true)).toMatchObject({ error: 'unavailable' })
})

it('discards a late policy response after switching channels', async () => {
  let channel: 'nightly' | 'stable' = 'nightly'
  const first = Promise.withResolvers<Response>()
  const publish = vi.fn<(state: DesktopPolicyState) => void>()
  const request = vi.fn<typeof fetch>().mockReturnValueOnce(first.promise).mockResolvedValue(Response.json({
    ...manifest, channel: 'stable', targets: { 'win-x64': { ...manifest.targets['win-x64'], minimumSupportedVersion: '1.0.0' } },
  }))
  const policy = new DesktopMandatoryUpdatePolicy(resolveDesktopPolicyConfig(resolveDesktopPolicyEnvironment(environment))!,
    { platform: 'win32', arch: 'x64', bundledDshVersion: '0.2.0', get channel() { return channel } }, publish, request,
    () => ({ version: '1.1.0', locale: 'zh-CN', timezoneOffsetSeconds: 28800 }))
  policies.push(policy)
  const initial = policy.check('launch')
  await Promise.resolve()
  channel = 'stable'
  const switched = policy.check('manual', true)
  first.resolve(Response.json(manifest))
  await Promise.all([initial, switched])
  expect(publish.mock.calls.some(([state]) => state.blocking)).toBe(false)
  expect(request.mock.calls.map(([url]) => url instanceof URL ? url.href : url))
    .toEqual([`${pages}policy.json`, `${pages}policy-stable.json`])
})

it('preserves Pages repository paths and isolates unsigned feeds', () => {
  expect(resolveDesktopAutoUpdateConfig(environment, 'win32', 'x64')).toMatchObject({
    provider: 'github', publicUrl: `${pages}feeds/win-x64/`, repository: 'owner/repository' })
  expect(() => { validateDesktopPackageEnvironment(environment, { platform: 'win32', arch: 'x64' }, { unsigned: true }) }).not.toThrow()
  expect(() => { validateDesktopPackageEnvironment(environment, { platform: 'win32', arch: 'x64' }) }).toThrow('unsigned')
  expect(() => resolveDesktopAutoUpdateConfig({ ...environment, DSH_DESKTOP_GITHUB_PAGES_URL: pages.replace('/unsigned/', '/') }, 'win32', 'x64')).toThrow('isolated')
  expect(() => resolveDesktopUploadConfig(environment, 'win32', 'x64')).toThrow('publish:github')
  expect(() => resolveDesktopPolicyEnvironment({ ...environment, DSH_DESKTOP_MANDATORY_UPDATE_CONFIG: '{"authentication":"feishu-test"}' })).toThrow('authentication')
  expect(() => resolveDesktopPolicyConfig({ ...resolveDesktopPolicyEnvironment(environment), authentication: 'feishu-test',
    allowedAuthOrigins: ['https://login.example.com'] })).toThrow('anonymous')
})
