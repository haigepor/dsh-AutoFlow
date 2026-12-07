import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { compareDesktopVersions } from '@deepseek-ai/dsh-desktop-publisher/desktop-version.mjs'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  desktopBuildDateSegment,
  suggestDesktopBuildVersion,
} from '../scripts/desktop-build-version-discovery.ts'

const PRERELEASE = '0.1.6-alpha.2'
const STABLE = '0.1.6'
const DATE = '20260921'
const directories: string[] = []
const github = {
  DSH_DESKTOP_UPDATE_PROVIDER: 'github',
  DSH_DESKTOP_GITHUB_REPOSITORY: 'owner/repository',
  DSH_DESKTOP_GITHUB_PAGES_URL: 'https://owner.github.io/repository/desktop/unsigned/',
  DSH_DESKTOP_UNSIGNED_UPDATES: '1',
}

async function artifactsWith(names: readonly string[]): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), 'dsh-discovery-'))
  directories.push(directory)
  for (const name of names) await writeFile(join(directory, name), '')
  return directory
}

afterEach(async () => {
  vi.unstubAllGlobals()
  for (const directory of directories.splice(0)) await rm(directory, { recursive: true, force: true })
})

describe('desktop build version discovery', () => {
  it('uses daily Windows numbering after both timestamp and daily builds', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    try {
      vi.setSystemTime(new Date('2026-12-01T12:34:56Z'))
      const artifactsRoot = await artifactsWith([
        'deepseek-harness-0.2.2-rc.3.20261201123456.1-win-x64-unsigned.exe',
      ])
      const suggestion = await suggestDesktopBuildVersion({
        productVersion: '0.2.2-rc.3', target: 'win-x64', environment: {}, artifactsRoot,
      })
      expect(suggestion).toBe('0.2.2-rc.3.20261201.2')
      expect(compareDesktopVersions(suggestion, '0.2.2-rc.3.20261126173115')).toBe(1)
      expect(compareDesktopVersions(suggestion, '0.2.2-rc.3.20261201.1')).toBe(1)
    } finally {
      vi.useRealTimers()
    }
  })

  it.each(['mac-x64', 'mac-arm64'] as const)('keeps the daily version format for %s', async (target) => {
    vi.useFakeTimers({ toFake: ['Date'] })
    try {
      vi.setSystemTime(new Date('2026-12-01T12:34:56Z'))
      const artifactsRoot = await artifactsWith([])
      await expect(suggestDesktopBuildVersion({ productVersion: PRERELEASE, target, environment: {}, artifactsRoot }))
        .resolves.toBe(`${PRERELEASE}.20261201.1`)
    } finally {
      vi.useRealTimers()
    }
  })

  it('formats the same UTC date regardless of the build host time zone', () => {
    expect(desktopBuildDateSegment(new Date('2026-09-21T00:05:00+08:00'))).toBe('20260920')
    expect(desktopBuildDateSegment(new Date('2026-01-05T12:00:00Z'))).toBe('20260105')
  })

  it('starts at one when nothing is taken', async () => {
    const artifactsRoot = await artifactsWith([])
    await expect(suggestDesktopBuildVersion({ productVersion: PRERELEASE, target: 'win-x64', environment: {}, date: DATE, artifactsRoot }))
      .resolves.toBe(`${PRERELEASE}.${DATE}.1`)
  })

  it('counts the approved timestamp bridge when returning to daily numbering', async () => {
    const artifactsRoot = await artifactsWith(['deepseek-harness-0.2.3-alpha.3.20261207143119.2-win-x64-unsigned.exe'])
    await expect(suggestDesktopBuildVersion({ productVersion: '0.2.3-alpha.3', target: 'win-x64', environment: {}, date: '20261207', artifactsRoot }))
      .resolves.toBe('0.2.3-alpha.3.20261207.3')
  })

  it('rejects an existing sequence that cannot be incremented exactly', async () => {
    const artifactsRoot = await artifactsWith([`deepseek-harness-${PRERELEASE}.${DATE}.9007199254740992-win-x64.exe`])
    await expect(suggestDesktopBuildVersion({ productVersion: PRERELEASE, target: 'win-x64', environment: {}, date: DATE, artifactsRoot }))
      .rejects.toThrow('safe integer range')
  })

  it('numbers a stable product version under the documented test prerelease', async () => {
    const artifactsRoot = await artifactsWith([`deepseek-harness-${STABLE}-test.${DATE}.4-win-x64.exe`])
    await expect(suggestDesktopBuildVersion({ productVersion: STABLE, target: 'win-x64', environment: {}, date: DATE, artifactsRoot }))
      .resolves.toBe(`${STABLE}-test.${DATE}.5`)
  })

  it('numbers after the highest local artifact for the same date', async () => {
    const artifactsRoot = await artifactsWith([
      `deepseek-harness-${PRERELEASE}.${DATE}.1-win-x64.exe`,
      `deepseek-harness-${PRERELEASE}.${DATE}.2-win-x64.exe`,
      `deepseek-harness-${PRERELEASE}.${DATE}.10-win-x64.exe`,
    ])
    await expect(suggestDesktopBuildVersion({ productVersion: PRERELEASE, target: 'win-x64', environment: {}, date: DATE, artifactsRoot }))
      .resolves.toBe(`${PRERELEASE}.${DATE}.11`)
  })

  it('ignores artifacts from another date or product version', async () => {
    const artifactsRoot = await artifactsWith([
      `deepseek-harness-${PRERELEASE}.20260920.7-win-x64.exe`,
      `deepseek-harness-0.1.5-alpha.1.${DATE}.9-win-x64.exe`,
      `deepseek-harness-${PRERELEASE}-win-x64.exe`,
      'unrelated.exe',
    ])
    await expect(suggestDesktopBuildVersion({ productVersion: PRERELEASE, target: 'win-x64', environment: {}, date: DATE, artifactsRoot }))
      .resolves.toBe(`${PRERELEASE}.${DATE}.1`)
  })

  it('reads macOS artifact names too', async () => {
    const artifactsRoot = await artifactsWith([
      `deepseek-harness-${PRERELEASE}.${DATE}.3-mac-arm64.dmg`,
      `deepseek-harness-${PRERELEASE}.${DATE}.3-mac-arm64.zip`,
    ])
    await expect(suggestDesktopBuildVersion({ productVersion: PRERELEASE, target: 'mac-arm64', environment: {}, date: DATE, artifactsRoot }))
      .resolves.toBe(`${PRERELEASE}.${DATE}.4`)
  })

  it('numbers after existing unnotarized DMG and ZIP artifacts', async () => {
    const artifactsRoot = await artifactsWith([
      `deepseek-harness-${PRERELEASE}.${DATE}.2-mac-arm64-unnotarized.dmg`,
      `deepseek-harness-${PRERELEASE}.${DATE}.4-mac-arm64-unnotarized.zip`,
      `deepseek-harness-${PRERELEASE}.${DATE}.9-mac-arm64-unnotarized.zip.blockmap`,
    ])
    await expect(suggestDesktopBuildVersion({ productVersion: PRERELEASE, target: 'mac-arm64', environment: {}, date: DATE, artifactsRoot }))
      .resolves.toBe(`${PRERELEASE}.${DATE}.5`)
  })

  it('counts unsigned Windows artifacts written under their own suffix', async () => {
    const artifactsRoot = await artifactsWith([
      `deepseek-harness-${PRERELEASE}.${DATE}.2-win-x64-unsigned.exe`,
      `deepseek-harness-${PRERELEASE}.${DATE}.5-win-x64-unsigned.exe.blockmap`,
    ])
    await expect(suggestDesktopBuildVersion({ productVersion: PRERELEASE, target: 'win-x64', environment: {}, date: DATE, artifactsRoot }))
      .resolves.toBe(`${PRERELEASE}.${DATE}.3`)
  })

  it('reads every GitHub release page without resolving COS upload settings', async () => {
    const request = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json(Array.from({ length: 100 }, (_, index) => ({ tag_name: index === 0 ? `desktop-v${PRERELEASE}.${DATE}.2-unsigned` : `plugin-v${index}` }))))
      .mockResolvedValueOnce(Response.json([{ tag_name: `desktop-v${PRERELEASE}.${DATE}.9-mac-x64-unsigned` }, { tag_name: 'desktop-v0.1.5.20260921.99' }]))
    vi.stubGlobal('fetch', request)
    const artifactsRoot = await artifactsWith([])
    await expect(suggestDesktopBuildVersion({ productVersion: PRERELEASE, target: 'win-x64', environment: { ...github, DSH_DESKTOP_AUTO_UPDATE_ENV: 'test' }, date: DATE, artifactsRoot }))
      .resolves.toBe(`${PRERELEASE}.${DATE}.10`)
    expect(request.mock.calls.map(([url]) => url)).toEqual([
      'https://api.github.com/repos/owner/repository/releases?per_page=100&page=1',
      'https://api.github.com/repos/owner/repository/releases?per_page=100&page=2',
    ])
    expect(request.mock.calls.every(([, options]) => options?.method === 'GET')).toBe(true)
  })

  it('keeps newer local versions when GitHub has an older published version and deployment is defaulted', async () => {
    vi.stubGlobal('fetch', vi.fn<typeof fetch>().mockResolvedValue(Response.json([{ tag_name: `desktop-v${STABLE}-test.${DATE}.4` }])))
    const artifactsRoot = await artifactsWith([`deepseek-harness-${STABLE}-test.${DATE}.7-win-x64-unsigned.exe`])
    await expect(suggestDesktopBuildVersion({ productVersion: STABLE, target: 'win-x64', environment: github, date: DATE, artifactsRoot }))
      .resolves.toBe(`${STABLE}-test.${DATE}.8`)
    expect(fetch).toHaveBeenCalledTimes(1)
  })

  it('discards a partial GitHub listing and numbers from local artifacts after a later page fails', async () => {
    const request = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json(Array.from({ length: 100 }, () => ({ tag_name: `desktop-v${PRERELEASE}.${DATE}.99-unsigned` }))))
      .mockResolvedValueOnce(new Response('unavailable', { status: 503 }))
    vi.stubGlobal('fetch', request)
    const artifactsRoot = await artifactsWith([`deepseek-harness-${PRERELEASE}.${DATE}.7-win-x64-unsigned.exe`])
    await expect(suggestDesktopBuildVersion({ productVersion: PRERELEASE, target: 'win-x64', environment: { ...github, DSH_DESKTOP_AUTO_UPDATE_ENV: 'test' }, date: DATE, artifactsRoot }))
      .resolves.toBe(`${PRERELEASE}.${DATE}.8`)
    expect(request).toHaveBeenCalledTimes(2)
  })
})
