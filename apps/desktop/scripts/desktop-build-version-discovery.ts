/**
 * Suggest the next build version for a product version, so the sequence number
 * is derived rather than remembered.
 *
 * `apps/desktop/packaging/README.md#release-versions` gives the form as `<product version>.<time segment>.<index>`
 * for a prerelease base and `<product version>-test.<date>.<index>` for a
 * stable one. What makes an index correct is which ones are taken, and that is
 * recorded where the builds went: GitHub Releases or the update bucket for an
 * uploaded build, and the local output directory for one handed over directly.
 * Reading published versions keeps numbering unique across machines, and a
 * fresh CI checkout has no local artifacts to fall back on.
 *
 * Reusing an index would overwrite a published installer and invalidate the
 * checksum in the feed that already points at it, so a remote listing
 * must answer completely: the listing follows its pages, and a query that
 * cannot finish within the deadline falls back to the local scan rather than
 * numbering against a partial answer.
 */

import { readdir } from 'node:fs/promises'
import { parse } from 'semver'
import { desktopBuildIdentity } from '@deepseek-ai/dsh-desktop-publisher/desktop-version.mjs'
import { z } from 'zod'
import { desktopBuildVersionPrefix, validateDesktopBuildVersion } from './desktop-build-version.mjs'
import { DESKTOP_AUTO_UPDATE_ENV, resolveDesktopAutoUpdateConfig, resolveDesktopUploadConfig, type DesktopAutoUpdateConfig } from '@deepseek-ai/dsh-desktop-publisher/desktop-auto-update-environment.mjs'
import { createDesktopCos, DESKTOP_COS_REGION } from '@deepseek-ai/dsh-desktop-publisher/desktop-cos.ts'
import type { DesktopPackageTargetName } from './package-target.ts'

/** How long the whole bucket listing may take before the suggestion falls back to local artifacts. */
const LISTING_DEADLINE_MS = 8_000

/** Objects one listing page may return. */
const LISTING_PAGE_SIZE = 1000

/** Artifact name electron-builder writes for one build, on either platform; unsigned and unnotarized builds add a suffix. */
const ARTIFACT = /(?:^|\/)deepseek-harness-(?<version>.+)-(?:mac|win)-(?:arm64|x64)(?:-unsigned|-unnotarized)?\.(?:exe|dmg|zip)$/u
const GITHUB_RELEASE = /^desktop-v(?<version>.+?)(?:-(?:mac-(?:arm64|x64)-)?unsigned)?$/u

/** Inputs that decide which versions are already taken. */
export interface DesktopBuildVersionSuggestionOptions {
  readonly productVersion: string
  readonly target: DesktopPackageTargetName
  readonly environment: NodeJS.ProcessEnv
  /** Date segment override; every platform defaults to UTC YYYYMMDD. */
  readonly date?: string
  /** Directory electron-builder writes installers into for this build. */
  readonly artifactsRoot: string
}

/**
 * Format a date as the convention's segment.
 * @param date - Date to format.
 * @returns The date as `YYYYMMDD` in UTC.
 */
export function desktopBuildDateSegment(date: Date = new Date()): string {
  return date.toISOString().slice(0, 10).replaceAll('-', '')
}

/**
 * Read the sequence numbers already used for one product version and date.
 * @param versions - Versions found in a bucket or directory.
 * @param product - Product prefix, including the stable test marker when applicable.
 * @param date - UTC calendar date shared by daily and retained timestamp builds.
 * @returns Every index present, unordered.
 */
function sequenceNumbers(versions: Iterable<string>, product: string, date: string): number[] {
  const numbers: number[] = []
  for (const version of versions) {
    const build = desktopBuildIdentity(version)
    if (build?.productVersion !== product || build.date !== date) continue
    const index = Number(build.sequence[0] ?? '0')
    if (!Number.isSafeInteger(index)) throw new Error('desktop package: build sequence exceeds the safe integer range')
    numbers.push(index)
  }
  return numbers
}

/**
 * Read the versions one output directory already holds.
 * @param artifactsRoot - Directory electron-builder wrote installers into.
 * @returns Versions parsed from artifact names.
 */
async function localVersions(artifactsRoot: string): Promise<string[]> {
  const entries = await readdir(artifactsRoot).catch(() => [])
  return entries.map(entry => ARTIFACT.exec(entry)?.groups?.version)
    .filter((version): version is string => version !== undefined && parse(version) !== null)
}

/**
 * Read a complete GitHub release listing, including platform-specific unsigned tags.
 * @param update Validated GitHub updater settings.
 * @returns Published desktop versions, or undefined if the listing cannot finish.
 */
async function githubVersions(update: DesktopAutoUpdateConfig): Promise<string[] | undefined> {
  const signal = AbortSignal.timeout(LISTING_DEADLINE_MS)
  const versions: string[] = []
  try {
    for (let page = 1; ; page++) {
      const response = await fetch(`https://api.github.com/repos/${update.repository}/releases?per_page=100&page=${page}`, {
        method: 'GET', headers: { accept: 'application/vnd.github+json', 'user-agent': 'DeepSeek-Harness-Desktop-Packaging' }, signal,
      })
      if (!response.ok) throw new Error(`GitHub release listing returned HTTP ${response.status}`)
      const releases = z.array(z.object({ tag_name: z.string() })).parse(await response.json())
      for (const release of releases) {
        const version = GITHUB_RELEASE.exec(release.tag_name)?.groups?.version
        if (version !== undefined && parse(version) !== null) versions.push(version)
      }
      if (releases.length < 100) return versions
    }
  } catch (unfinished) {
    process.stdout.write(`desktop package: GitHub Releases did not answer completely (${
      unfinished instanceof Error ? unfinished.message : String(unfinished)}); numbering from local artifacts\n`)
    return undefined
  }
}

/**
 * Read every version from the configured publication provider.
 * @param options - Product version, target, and publication settings.
 * @returns Published versions, or undefined when the provider cannot be listed completely in time.
 */
async function remoteVersions(options: DesktopBuildVersionSuggestionOptions): Promise<string[] | undefined> {
  const platform = options.target === 'win-x64' ? 'win32' as const : 'darwin' as const
  const arch = options.target === 'mac-arm64' ? 'arm64' : 'x64'
  // An unconfigured destination has nothing to be unique against; an invalid one must not be mistaken for it.
  if (options.environment[DESKTOP_AUTO_UPDATE_ENV] === undefined
    && options.environment.DOWNLOAD_TEST_ORIGIN === undefined
    && options.environment.DSH_DESKTOP_UPDATE_PROVIDER === undefined) return undefined
  const destination = resolveDesktopAutoUpdateConfig(options.environment, platform, arch)
  if (destination.provider === 'github') return githubVersions(destination)
  const update = resolveDesktopUploadConfig(options.environment, platform, arch)
  const secretId = options.environment[update.secretIdEnvName]?.trim()
  const secretKey = options.environment[update.secretKeyEnvName]?.trim()
  if (secretId === undefined || secretId === '' || secretKey === undefined || secretKey === '') return undefined
  // The SDK has no per-request abort, so its own timeout is what releases an unanswered socket.
  const cos = createDesktopCos({ secretId, secretKey }, LISTING_DEADLINE_MS)
  const deadline = Date.now() + LISTING_DEADLINE_MS
  const versions: string[] = []
  let marker: string | undefined
  try {
    do {
      const page = await Promise.race([
        new Promise<{ keys: string[]; next: string | undefined }>((resolveListing, rejectListing) => {
          cos.getBucket({
            Bucket: update.bucket, Region: DESKTOP_COS_REGION, MaxKeys: LISTING_PAGE_SIZE,
            Prefix: `${update.binaryKeyPrefix}/deepseek-harness-`, ...marker === undefined ? {} : { Marker: marker },
          }, (error, data) => {
            if (error !== null && error !== undefined) rejectListing(error instanceof Error ? error : new Error(String(error)))
            else {
              resolveListing({
                keys: (data?.Contents ?? []).map(object => object.Key),
                next: data?.IsTruncated === 'true' ? data.NextMarker ?? data.Contents?.at(-1)?.Key : undefined,
              })
            }
          })
        }),
        new Promise<never>((_resolveDeadline, rejectDeadline) => {
          setTimeout(() => rejectDeadline(new Error('listing deadline')), Math.max(0, deadline - Date.now())).unref()
        }),
      ])
      for (const key of page.keys) {
        const version = ARTIFACT.exec(key)?.groups?.version
        if (version !== undefined && parse(version) !== null) versions.push(version)
      }
      marker = page.next
    } while (marker !== undefined)
  }
  catch (unfinished) {
    // Numbering against a partial listing could reuse a published index, so an unfinished query yields nothing.
    process.stdout.write(`desktop package: the update bucket did not answer completely (${
      unfinished instanceof Error ? unfinished.message : String(unfinished)}); numbering from local artifacts\n`)
    return undefined
  }
  return versions
}

/**
 * Suggest the next build version for the current time segment, numbering after what is already taken.
 * @param options - Product version, target, and environment to search.
 * @returns A validated build version whose index is free.
 */
export async function suggestDesktopBuildVersion(options: DesktopBuildVersionSuggestionOptions): Promise<string> {
  const segment = options.date ?? desktopBuildDateSegment()
  const prefix = `${desktopBuildVersionPrefix(options.productVersion)}${segment}.`
  const published = await remoteVersions(options)
  const taken = new Set([...(published ?? []), ...await localVersions(options.artifactsRoot)])
  const used = sequenceNumbers(taken, desktopBuildVersionPrefix(options.productVersion).slice(0, -1), segment.slice(0, 8))
  const next = used.length === 0 ? 1 : Math.max(...used) + 1
  const suggestion = validateDesktopBuildVersion(`${prefix}${String(next)}`, options.productVersion)
  process.stdout.write(`desktop package: numbering ${suggestion} after ${String(used.length)} ${
    published === undefined ? 'local artifact' : 'published/local build'}${used.length === 1 ? '' : 's'} for ${prefix}*\n`)
  return suggestion
}
