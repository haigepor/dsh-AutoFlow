/** Current-profile plugin and bundle management over shared dsh plugin operations. */
import { createHash, randomUUID } from 'node:crypto'
import { existsSync, lstatSync, readFileSync } from 'node:fs'
import { readFile, rm } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { withFileLock, writeFileAtomic } from '@deepseek-ai/dsh-atomic-write'
import { Context } from '@deepseek-ai/cordis'
import type { EntryOptions } from '@deepseek-ai/cordis-plugin-loader'
import type { PatchOptions } from '@deepseek-ai/cordis-plugin-include'
import z from '@deepseek-ai/schemastery'
import semver from 'semver'
import { TypertRemoteService, Remote, RemoteError, remoteErrorOf } from '@deepseek-ai/dsh-typert-protocol'
import { detailImageResponse, NPM_FILE_SOURCES } from '@deepseek-ai/dsh-plugin-detail'
import type { NpmFileSource } from '@deepseek-ai/dsh-plugin-detail/types'
import { MAX_TIMER_DELAY_MS } from '@deepseek-ai/dsh-timeout'
import type {} from '@deepseek-ai/dsh-client-connection'
import { readBundleDocument, readBundleImage, type BundleDetailOptions } from './bundle-detail.ts'
import { pluginEntryId, readPluginInventory } from '@deepseek-ai/dsh-host-plugin-inventory'
import {
  readPluginMetaAsync, readPluginIcon, readProfileManifest, resolveBundleDir,
  loadOverlayPatches, composeEntries, readProfilePatches, bundlePatchPaths,
  evaluatePluginCompatibility, readProfileCompatibility, readProfileVersionExemptions, setProfileVersionExemption,
  PROFILE_COMPATIBILITY_FILENAME, resolveBundleUpdateSource, bundleFeatureConfigPath, readBundleFeatureConfig,
  stageBundleFeatureConfigUpdate, resolveBundleUpdateManager, getDshRuntimeVersion, ResolutionRestartRequired,
  validatePluginVersionExemption, assertBundlePlatform, UnsupportedBundlePlatformError,
} from '@deepseek-ai/dsh-app-boot'
import { OPTIONAL_BUNDLES, OFFICIAL_ON_DEMAND_CATALOG, PROTECTED_PLUGINS } from '@deepseek-ai/dsh-official-bundles'
import type {} from '@deepseek-ai/dsh-hmr'
import type {} from '@deepseek-ai/dsh-cmdline'
import type {} from '@deepseek-ai/dsh-client-connection'
import type { PluginIcon, RuntimeResolution, ProfileContext, ProfileManifest } from '@deepseek-ai/dsh-app-boot'
import type {} from '@deepseek-ai/dsh-host-webserver'
import type {} from '@deepseek-ai/dsh-jobs'
import type { DshBundleExample, DshBundleFeature, DshBundleFeatureKind, LocalizedText, PluginLocalizedMeta } from '@deepseek-ai/dsh-package-manifest'
import { bundleManifest, readProfileRegistry, registryArguments, runProfilePnpm, saveManifest, viewProfilePackage } from './operations.ts'
import { classifyInstallFailure } from './install-failure.ts'
import { officialBundleInstallTarget } from './official-install-target.ts'
import { dependencySpec, InvalidInstallSpecError, parseInstallSpec, pinnedGitOrigin, type ParsedInstallSpec } from './install-spec.ts'
import { attributeFailure, normalizeRegistry, NPMMIRROR_REGISTRY, registryPlan } from './registry.ts'
import { flatten, readPluginFeatureEnabled, writePluginEnabled, writePluginEnabledBatch } from './patch.ts'
import { incompatiblePlugin, ManagementFailure } from './failure.ts'
import { PluginManagerError, readProfileState } from './error.ts'
import { installPluginReference } from './plugin-reference.ts'
import { approveBuilds, recordPendingBuilds } from './build-approval.ts'
import { checkGitConnection, checkGithubConnection, type GithubConnectionFailure } from './github-connection.ts'
import { cacheBundleUpdate, discoverBundleUpdate, updateCacheDirectory, validateBundleArchive, type UpdateLimits } from './github-updates.ts'
import { UpdateMetadata, UpdateMetadataError } from './update-metadata.ts'
import { parseArtifactDownloadChoice } from './artifact-download.ts'
import { backupUpdateEntry, readAutomaticUpdates, writeAutomaticUpdate, type UpdateEntryBackup } from './update-state.ts'
import { chooseGitTransport, sshGitSpec } from './git-transport.ts'
import { newerVersions, VERSION_FIELDS, VERSION_LIST_FIELDS, versionFacts } from './versions.ts'
import type {
  BundleFeatureInfo, BundleInfo, BundleRowInfo, BundleUpdateInfo, ChangeResult, InspectOptions,
  InstallBundleOptions, ManagementError, PackageResult, PluginChange, PluginRestartGeneration, PluginEntryId,
  PluginInfo, PluginInstallCancellation, PluginInstallProgress, PluginInstallRequestId, PluginRegistries, PluginSpecInspection,
  Registry, BundleDetail, ListVersionsOptions, PluginUpdateResult, PluginUpdateStep, PluginVersion,
  PluginVersionList, RegistryAttempt, UpdateBundleOptions, ListBundlesOptions,
  PluginOperation, PluginOperationId,
} from './types.ts'
export type * from './types.ts'
export { classifyInstallFailure, type InstallFailureFacts } from './install-failure.ts'
export { PluginManagerError, type PluginManagerErrorCode } from './error.ts'
export { InvalidInstallSpecError, parseInstallSpec, pinnedGitOrigin, type ParsedInstallSpec } from './install-spec.ts'

/** The pnpm executable, registries, and limits for diagnostics, lookups and connection checks. */
export interface Config {
  /** Client deadline for waiting for a replacement Web Host to become ready. */
  restartTimeoutMs?: number
  /** Milliseconds after startup readiness before the first automatic update sweep runs. */
  initialUpdateDelayMs?: number
  /** Interval between automatic stable-release checks, in milliseconds. */
  updateIntervalMs?: number
  /** Deadline for one complete official update metadata response. */
  updateTimeoutMs?: number
  /** Official project Pages indexes, keyed by GitHub owner/repository; other sources retain REST discovery. */
  updateIndexes?: Record<string, string>
  /** Time successful official metadata remains fresh; shared by automatic and manual checks. */
  updateMetadataCacheMs?: number
  /** Minimum delay after unavailable metadata or a rate limit without a later server deadline. */
  updateMetadataBackoffMs?: number
  /** Maximum retained metadata documents and successful package checks. */
  updateMetadataCacheEntries?: number
  /** Public archive network and parallelism settings; archive timeouts measure inactivity. */
  updateDownload?: Partial<UpdateLimits['download']>
  /** Maximum JSON response bytes. */
  updateJsonBytes?: number
  /** Maximum compressed plugin archive bytes. */
  updateArchiveBytes?: number
  /** Maximum total expanded archive content bytes. */
  updateExpandedBytes?: number
  /** Maximum release-list pages before refusing an incomplete check. */
  updateReleasePages?: number
  /** The pnpm executable name or path; resolved through `PATH` like the `dsh plugin` command. */
  pnpmCommand?: string
  /** Maximum retained package-operation diagnostic bytes. */
  outputBytes?: number
  /** Maximum time to wait for another process's profile package operation. */
  lockWaitMs?: number
  /** Bound on one registry lookup an inspection runs, in milliseconds. */
  inspectTimeoutMs?: number
  /** Maximum duration of the GitHub repository connection check before installation, in milliseconds. */
  githubConnectionTimeoutMs?: number
  /** Maximum duration of each HTTP(S) and SSH access probe of a self-hosted Git repository before installation, in milliseconds. */
  gitTransportTimeoutMs?: number
  /** Maximum time one captured package run may print nothing before the manager terminates it, in milliseconds. */
  idleTimeoutMs?: number
  /** The registry lookups and installations ask first, as an http(s) URL; absent, the one pnpm's own configuration names. */
  registry?: string
  /**
   * Registries asked in turn, as http(s) URLs, while the one before is unreachable or holds no copy of the package.
   * A registry outside this set and `registry` is asked alone, and so is the one pnpm's own configuration names
   * unless that is npm's own registry or one of these.
   */
  fallbackRegistries?: string[]
  /** How many of the newest versions above the installed one a version listing reads and returns. */
  versionListLimit?: number
  /** How many single-version registry lookups a version listing runs at once. */
  versionLookupConcurrency?: number
  /** Largest bundle detail document, and largest locale file read for one, in bytes. */
  detailMaxBytes?: number
  /** Largest image served beside a bundle detail document, in bytes. */
  detailImageMaxBytes?: number
  /** Deadline of one npm file CDN request for an offered bundle's detail document. */
  detailFetchTimeoutMs?: number
  /** npm file CDNs that offered bundles are read from, in order; a read's `npmFileSources` moves the CDNs it names first. */
  detailNpmFileSources?: NpmFileSource[]
}

/** The Fetch route serving images beside bundle detail documents. */
const DETAIL_FILE_PATH = '/api/plugin-manager/detail-file'

/** An http(s) URL, as pnpm's `--registry` takes it. */
const REGISTRY_URL = /^https?:\/\/\S+$/

/** The profile files an installation writes and a failed or cancelled one restores. */
const RESTORED_FILES = ['package.json', 'pnpm-lock.yaml'] as const

/** The manifest fields an inspection reads for a registry spec. */
const INSPECT_FIELDS = ['name', 'version', 'description', 'dsh'] as const

/** pnpm's colour escapes, which a JSON answer may be wrapped in. */
const ANSI_SEQUENCE = /\x1b\[[0-9;]*m/g

function featureText(value: unknown): value is LocalizedText {
  return typeof value === 'string' && value.trim() !== ''
    || typeof value === 'object' && value !== null && !Array.isArray(value)
      && typeof (value as { en?: unknown }).en === 'string'
      && Object.values(value).every(text => typeof text === 'string')
}

/** Reject categories outside the stable Client display vocabulary. */
function featureKind(value: unknown): value is DshBundleFeatureKind {
  return value === 'prompt' || value === 'skill' || value === 'script' || value === 'ui' || value === 'other'
}

/** Validate feature choices against the package's own inserted rows. */
function declaredFeatures(manifest: ProfileManifest, rows: EntryOptions[]): DshBundleFeature[] {
  const value: unknown = manifest.dsh?.bundle?.features
  if (value === undefined) return []
  if (!Array.isArray(value)) throw new Error('dsh.bundle.features must be an array')
  const ids = new Set<string>(), rowIds = new Set<string>()
  return value.map((entry: unknown) => {
    if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) throw new Error('Invalid bundle feature')
    const feature = entry as Partial<DshBundleFeature>
    if (typeof feature.id !== 'string' || !/^[a-z][a-z0-9-]*$/.test(feature.id)
      || typeof feature.rowId !== 'string' || !/^[a-z][a-z0-9-]*$/.test(feature.rowId)
      || !featureText(feature.title) || !featureText(feature.description)
      || feature.details !== undefined && !featureText(feature.details)
      || feature.icon !== undefined && (typeof feature.icon !== 'string' || feature.icon.trim() === '')
      || feature.kind !== undefined && !featureKind(feature.kind)
      || typeof feature.defaultEnabled !== 'boolean' || ids.has(feature.id) || rowIds.has(feature.rowId)) {
      throw new Error('Invalid or duplicate bundle feature declaration')
    }
    const matches = rows.filter(candidate => candidate.id === feature.rowId)
    if (matches.length !== 1 || (matches[0]?.disabled === true) === feature.defaultEnabled) {
      throw new Error(`Bundle feature ${feature.id} must name one row with its declared default state`)
    }
    ids.add(feature.id)
    rowIds.add(feature.rowId)
    return feature as DshBundleFeature
  })
}

/** Validate the finite, localized prompts before they cross the Remote. */
function declaredExamples(manifest: ProfileManifest): DshBundleExample[] {
  const value: unknown = manifest.dsh?.bundle?.examples
  if (value === undefined) return []
  if (!Array.isArray(value) || value.length > 6) throw new Error('dsh.bundle.examples must contain at most six prompts')
  const ids = new Set<string>()
  return value.map((entry: unknown) => {
    if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) throw new Error('Invalid bundle example')
    const example = entry as Partial<DshBundleExample>
    if (typeof example.id !== 'string' || !/^[a-z][a-z0-9-]*$/.test(example.id) || ids.has(example.id)
      || !featureText(example.prompt)
      || (typeof example.prompt === 'string' ? [example.prompt] : Object.values(example.prompt))
        .some(prompt => prompt.trim() === '' || prompt.length > 1_000)) {
      throw new Error('Invalid or duplicate bundle example declaration')
    }
    ids.add(example.id)
    return example as DshBundleExample
  })
}

/** Preserve the exact observed diagnostic, including non-Error failures. */
function messageOf(error: unknown): string { return error instanceof Error ? error.message : String(error) }

/** An expected refusal keeps its code; anything else becomes an operation error carrying its exact diagnostic. */
function managementError(error: unknown): ManagementError {
  if (error instanceof UnsupportedBundlePlatformError) return { code: 'unsupported-platform', platforms: [...error.platforms] }
  if (!(error instanceof ManagementFailure)) return { code: 'operation-error', diagnostic: messageOf(error) }
  return { code: error.code, ...error.incompatible === undefined ? {} : { incompatible: error.incompatible } }
}

/** The caller stopped an installation; its files are restored before this is thrown. */
class InstallCancelledError extends Error {
  constructor() {
    super('Installation cancelled')
    this.name = 'InstallCancelledError'
  }
}

/** One installation the manager owns until its call settles. */
interface InstallControl {
  readonly abort: AbortController
  /** `applying` once pnpm has exited and the bundle is being selected and loaded, which cannot be stopped. */
  phase: 'installing' | 'applying'
  /** The active install's result, shared with clients recovering a lost response. */
  result: Promise<ChangeResult | null>
}

/** A manifest field that is a string, when the manifest carries one. */
function stringField(manifest: object, field: string): string | undefined {
  const value = (manifest as Record<string, unknown>)[field]
  return typeof value === 'string' ? value : undefined
}

/** The fields of the dsh installation's own manifest the manager reads. */
interface InstallationManifest {
  dependencies?: Record<string, string>
}

/** What a package manifest says about the package: identity, one-liner, and whether it is a bundle. */
function inspectionOf(kind: 'registry' | 'path', manifest: object, registry: Registry): Extract<PluginSpecInspection, { status: 'accepted' }> {
  const dsh = (manifest as { dsh?: unknown }).dsh
  const declared = typeof dsh === 'object' && dsh !== null ? dsh as { bundle?: unknown } : undefined
  const bundle = declared !== undefined && typeof declared.bundle === 'object' && declared.bundle !== null
  const name = stringField(manifest, 'name')
  const version = stringField(manifest, 'version')
  const description = stringField(manifest, 'description')
  return {
    status: 'accepted', kind, bundle, registry,
    ...name === undefined ? {} : { name },
    ...version === undefined ? {} : { version },
    ...description === undefined || description === '' ? {} : { description },
  }
}

function refused(problem: Extract<PluginSpecInspection, { status: 'refused' }>['problem'], reason: string): PluginSpecInspection {
  return { status: 'refused', problem, reason }
}

/**
 * An installed bundle an update can replace and its installed version: a registry copy with its parsed registry spec,
 * or a Git copy with the saved spec that installs it again and the repository directory it pins.
 */
type UpdateTarget<B> =
  | { kind: 'registry'; bundle: B; installed: string; parsed: Extract<ParsedInstallSpec, { kind: 'registry' }> }
  | { kind: 'git'; bundle: B; installed: string; source: string; origin: string }

/** What an update installs: the target spec, the registry asked first when one is named, and whether the save is exact. */
interface UpdatePlan {
  spec: string
  registry: Registry | undefined
  saveExact: boolean
}

/**
 * Why an update cannot replace a listed bundle, or what it replaces.
 * @param bundle The listed bundle, or undefined for a name the inventory does not list.
 * @param name The package name, for the refusal.
 * @returns The bundle, its installed version, and how it was installed; or the refusal's diagnostic.
 */
function updateRefusal<B extends Pick<BundleInfo, 'name' | 'installed' | 'availability' | 'official' | 'version' | 'source' | 'readOnlyReason'>>(
  bundle: B | undefined, name: string,
): UpdateTarget<B> | string {
  if (bundle === undefined || !bundle.installed || bundle.availability !== 'profile' || bundle.official || bundle.source === undefined) {
    return `${name} is not a third-party package installed in this profile`
  }
  // A management bundle cannot be removed, so it cannot be replaced either.
  if (bundle.readOnlyReason !== undefined) return `${bundle.name} carries plugin management and cannot be removed`
  const installed = bundle.version
  if (installed === undefined || semver.valid(installed) === null) return `${bundle.name} declares no semver version`
  // Only a pinned commit reinstalls the removed version when its replacement fails.
  const origin = pinnedGitOrigin(bundle.source)
  if (origin !== undefined) return { kind: 'git', bundle, installed, source: bundle.source, origin }
  const parsed = parsedForRegistry(bundle.source)
  // A protocol in the saved range, such as an `npm:` alias, names another package than the dependency.
  if (parsed.kind !== 'registry' || parsed.name !== bundle.name || parsed.range?.includes(':') === true) {
    return `${bundle.name} is installed neither from a registry under its own name nor from a Git commit`
  }
  return { kind: 'registry', bundle, installed, parsed }
}

/** What asking planned registries in turn answered: the parsed output and the registry that gave it, or the last refusal. */
type RegistryAnswer =
  | { status: 'answered'; answer: unknown; registry: Registry; attempts: RegistryAttempt[] }
  | { status: 'refused'; problem: NonNullable<RegistryAttempt['problem']>; reason: string; attempts: RegistryAttempt[] }

/**
 * Map items with at most `limit` calls in flight, stopping new calls once one answers `stop`.
 * @param items - the items, in order.
 * @param limit - the most calls in flight.
 * @param map - the call for one item.
 * @param stop - whether an answer ends the remaining calls.
 * @returns the answers of the calls that ran, in item order; items after a stop stay absent.
 */
async function mapConcurrent<T, R>(
  items: readonly T[], limit: number, map: (item: T) => Promise<R>, stop: (answer: R) => boolean,
): Promise<(R | undefined)[]> {
  const answers: (R | undefined)[] = items.map(() => undefined)
  let next = 0
  let stopped = false
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (!stopped && next < items.length) {
      const index = next++
      const answer = await map(items[index] as T)
      answers[index] = answer
      if (stop(answer)) stopped = true
    }
  }))
  return answers
}

/** The refusal `pnpm view --json` prints on stdout, `{ error: { code, message } }`, as one log line; empty for anything else. */
function printedError(printed: string): string {
  let parsed: unknown
  try { parsed = JSON.parse(printed || 'null') }
  catch { return '' /* not JSON: nothing pnpm printed as a refusal */ }
  const error = typeof parsed === 'object' && parsed !== null ? (parsed as { error?: unknown }).error : undefined
  if (typeof error !== 'object' || error === null) return ''
  const { code, message } = error as { code?: unknown; message?: unknown }
  return [code, message].filter((part): part is string => typeof part === 'string').join('  ')
}

/** What applying the saved profile reports into a change result. */
type Reload = Pick<ChangeResult, 'warnings' | 'restartReason'>

/** The bundles a profile manifest selects. */
function bundleSelection(manifest: ProfileManifest): readonly string[] {
  return manifest.dsh?.profile?.bundles ?? []
}

/**
 * The package an installation spec names before pnpm runs: a registry name, a local directory's manifest name, or the
 * dependency saved with this git or tarball spec or the SSH form of its Git URL, compared as the plugin list shows saved specs.
 * @param spec The installation spec.
 * @param dependencies The profile's saved dependencies.
 * @param profileDir The profile directory saved local paths are relative to.
 * @returns The package name, or `undefined` when only the installation tells it.
 */
function specPackageName(spec: string, dependencies: Readonly<Record<string, string>>, profileDir: string): string | undefined {
  const parsed = parsedForRegistry(spec)
  if (parsed.kind === 'registry') return parsed.name
  if (parsed.kind === 'path') return packageName(parsed.path)
  const alternative = parsed.kind === 'tarball' && parsed.path !== undefined ? `file:${parsed.path}` : sshGitSpec(parsed)
  const specs = alternative === undefined ? [spec] : [spec, alternative]
  return Object.entries(dependencies).find(([dependency, saved]) => specs.includes(dependencySpec(dependency, saved, profileDir)))?.[0]
}

/** The package name a local directory declares, or `undefined` without a readable manifest. */
function packageName(dir: string): string | undefined {
  try {
    return readProfileManifest('dsh', dir).name
  } catch (_error) {
    // pnpm reports the unreadable directory itself.
    return undefined
  }
}

/** The spec's form, for deciding whether a failed attempt was the registry's; a form the parser refuses has no host of its own. */
function parsedForRegistry(spec: string): ParsedInstallSpec {
  try {
    return parseInstallSpec(spec)
  } catch (error) {
    /* v8 ignore next -- parseInstallSpec throws nothing but its own refusal */
    if (!(error instanceof InvalidInstallSpecError)) throw error
    return { kind: 'registry', spec, name: spec }
  }
}

/** Only registry package names are retained before installation resolves its target. */
function installOperationTarget(spec: string): string | null {
  let parsed: ParsedInstallSpec
  try { parsed = parseInstallSpec(spec) }
  catch (_error) { return null /* Invalid specs remain private; installation owns their refusal. */ }
  return parsed.kind === 'registry' ? parsed.name : null
}

/** Exemption facts use canonical package identity, never the raw request or installed version. */
function exemptionOperationIdentity(packageVersion: string, runtimeVersion: string): Pick<PluginOperation, 'target' | 'version'> {
  try { validatePluginVersionExemption(packageVersion, runtimeVersion) }
  catch (_error) { return { target: null } /* The operation still owns validation failure reporting. */ }
  const separator = packageVersion.lastIndexOf('@')
  return { target: installOperationTarget(packageVersion.slice(0, separator)),
    version: diagnosticVersion(packageVersion.slice(separator + 1)) }
}

/** Unusable file metadata must not discard the rest of an operation record. */
function diagnosticVersion(value: unknown): string | undefined {
  return typeof value === 'string' && value.length <= 128 ? value : undefined
}

declare module '@deepseek-ai/cordis' {
  interface Context {
    /** Persistent management of the current profile's composition and packages. */
    pluginManager: PluginManager
  }
}

/** Manage profile files and apply their declared reload lifecycle. */
export class PluginManager extends TypertRemoteService {
  static inject = ['loader', 'profileContext']
  static Config: z<Config> = z.object({
    restartTimeoutMs: z.number().step(1).min(1000).default(180000),
    initialUpdateDelayMs: z.number().step(1).min(0).max(MAX_TIMER_DELAY_MS).default(5000),
    updateIntervalMs: z.number().step(1).min(60000).default(3600000),
    updateTimeoutMs: z.number().step(1).min(1000).default(20000),
    updateIndexes: z.dict(z.string()).default({
      'haigepor/dsh-AutoFlow': 'https://haigepor.github.io/dsh-AutoFlow/plugins/stable/index.json',
    }),
    updateMetadataCacheMs: z.number().step(1).min(0).max(MAX_TIMER_DELAY_MS).default(900000),
    updateMetadataBackoffMs: z.number().step(1).min(1000).max(MAX_TIMER_DELAY_MS).default(60000),
    updateMetadataCacheEntries: z.number().step(1).min(1).max(256).default(64),
    updateDownload: z.object({
      idleTimeoutMs: z.number().step(1).min(1000).default(60000),
      probeTimeoutMs: z.number().step(1).min(1000).default(4000),
      probeBytes: z.number().step(1).min(1024).max(1048576).default(131072),
      probeCacheMs: z.number().step(1).min(1000).default(300000),
      slowWindowMs: z.number().step(1).min(1000).default(30000),
      minimumBytesPerSecond: z.number().step(1).min(1).default(32768),
      connections: z.number().step(1).min(1).max(16).default(4),
      pieceBytes: z.number().step(1).min(65536).max(67108864).default(8388608),
      source: z.object({ source: z.string().pattern(/^(?:auto|github|gh-proxy|gh-proxy-org|ghfast|ghproxy|custom)$/u).default('auto'),
        customPrefix: z.string() }).default({ source: 'auto' }),
    }).default({}),
    updateJsonBytes: z.number().step(1).min(1024).default(1048576),
    updateArchiveBytes: z.number().step(1).min(1024).default(67108864),
    updateExpandedBytes: z.number().step(1).min(1024).default(268435456),
    updateReleasePages: z.number().step(1).min(1).max(100).default(10),
    pnpmCommand: z.string().default('pnpm'),
    outputBytes: z.number().step(1).min(1).default(16384),
    lockWaitMs: z.number().step(1).min(0).default(120000),
    inspectTimeoutMs: z.number().step(1).min(1000).default(20000),
    githubConnectionTimeoutMs: z.number().step(1).min(1000).default(5000),
    gitTransportTimeoutMs: z.number().step(1).min(1000).default(5000),
    idleTimeoutMs: z.number().step(1).min(1000).default(600000),
    registry: z.string().pattern(REGISTRY_URL),
    fallbackRegistries: z.array(z.string().pattern(REGISTRY_URL)).default([NPMMIRROR_REGISTRY]),
    versionListLimit: z.number().step(1).min(1).default(20),
    versionLookupConcurrency: z.number().step(1).min(1).default(4),
    detailMaxBytes: z.natural().min(1).default(1024 * 1024),
    detailImageMaxBytes: z.natural().min(1).default(5 * 1024 * 1024),
    detailFetchTimeoutMs: z.natural().min(1).max(MAX_TIMER_DELAY_MS).default(15000),
    detailNpmFileSources: z.array(z.union(NPM_FILE_SOURCES)).min(1).default([...NPM_FILE_SOURCES]),
  })
  /** Management bundles remain protected if their files become unreadable. */
  private readonly managementBundles = new Set<string>()
  /**
   * The registry each package was last installed from by this manager in this process. pnpm verifies lockfile tarball
   * URLs against its default registry unless they belong to a named registry, so a later removal names it again.
   */
  private readonly installedFrom = new Map<string, Registry>()
  private readonly ownerEntryId: string | undefined
  private readonly packageOperations = new Set<Promise<unknown>>()
  private readonly profile: ProfileContext
  private readonly outputBytes: number
  private readonly lockWaitMs: number
  private readonly inspectTimeoutMs: number
  private readonly githubConnectionTimeoutMs: number
  private readonly gitTransportTimeoutMs: number
  private readonly idleTimeoutMs: number
  private readonly pnpmCommand: string
  private readonly versionListLimit: number
  private readonly versionLookupConcurrency: number
  private readonly configuredRegistries: Omit<PluginRegistries, 'resolved'>
  private readonly ownerContext: Context
  private readonly abort = new AbortController()
  private pluginListing: Promise<PluginInfo[]> | undefined
  private bundleListing: Promise<BundleInfo[]> | undefined
  private readonly bundleMetas = new Map<string, {
    readonly meta: PluginLocalizedMeta | undefined
    readonly icons: readonly (readonly [string, PluginIcon])[]
  }>()
  private inventoryRevision = 0
  /** Installations by request id, from their call until it settles. */
  private readonly installs = new Map<PluginInstallRequestId, InstallControl>()
  private readonly actions = new Map<string, (input: Record<string, string>, signal: AbortSignal) => Promise<string>>()
  private iconAssets = new Map<string, PluginIcon>()
  private webIcons = false
  private readonly updateLimits: UpdateLimits
  private readonly updateMetadata: UpdateMetadata
  private readonly updateStates = new Map<string, BundleUpdateInfo>()
  private readonly updateChecks = new Map<string, Promise<BundleUpdateInfo>>()
  private readonly updateInstalls = new Map<string, Promise<ChangeResult>>()
  private readonly restartBundles = new Set<string>()
  private readonly managedUpdateVersions = new Map<string, { currentVersion: string | undefined; version: string }>()
  private updateSweep: Promise<void> | undefined
  // 同一 Node 进程内重新加载服务不能伪装成后台重启。
  private readonly restartGeneration = createHash('sha256').update(`${process.pid}:${performance.timeOrigin}`).digest('hex') as PluginRestartGeneration
  private restarting = false
  private pendingRequests = 0
  private applicationReady = false
  private readonly restartTimeoutMs: number
  private readonly detail: BundleDetailOptions
  /**
   * Display metadata by module specifier and resolution base, for the runtime resolution in {@link metasResolution}.
   * Every change and every newly published resolution clears it, so a reinstall that keeps the version is reread; a
   * diagnostic is never kept.
   */
  private readonly metas = new Map<string, PluginLocalizedMeta | undefined>()
  private metasResolution: RuntimeResolution | undefined

  constructor(ctx: Context, config: Config) {
    super(ctx, 'pluginManager')
    this.ownerEntryId = ctx.fiber.entry?.id
    this.ownerContext = ctx
    this.profile = ctx.profileContext
    this.restartTimeoutMs = (config as Required<Config>).restartTimeoutMs
    ctx.on('plugin-manager/changed', () => {
      this.inventoryRevision++
      this.pluginListing = undefined
      this.bundleListing = undefined
      this.metas.clear()
      this.bundleMetas.clear()
    })
    ctx.on('internal/status', (fiber) => {
      const entry = fiber.entry
      if (entry === undefined || fiber.parent.fiber.entry === entry || this.abort.signal.aborted) return
      this.ownerContext.emit('plugin-manager/changed', { reason: 'plugin' })
    })
    ctx.inject(['connection'], (connectionCtx) => {
      connectionCtx.on('connection/request', async (request, response, next) => {
        if (this.restarting) { response.writeHead(503); response.end(); return }
        const restart = new URL(request.url ?? '/', 'http://localhost').pathname === '/api/pluginManager/restartAfterUpdate'
        if (request.method === 'GET' || request.method === 'HEAD' || restart) { await next(); return }
        this.pendingRequests++
        try { await next() } finally { this.pendingRequests-- }
      })
      connectionCtx.effect(() => connectionCtx.connection.fetch.register({
        path: '/api/plugins/restart-status', methods: ['GET'], requestBody: 'buffered',
        fetch: () => Promise.resolve(Response.json(this.restartStatus(), { headers: { 'cache-control': 'no-store' } })),
      }), 'plugin-manager: authenticated restart readiness')
    })
    ctx.inject(['webServer'], (webCtx) => {
      webCtx.effect(() => {
        this.webIcons = true
        this.bundleMetas.clear()
        const remove = webCtx.webServer.register({ kind: 'prefix', path: '/plugin-icons', handler: (req, res) => {
          if (req.method !== 'GET' && req.method !== 'HEAD') {
            res.writeHead(405, { allow: 'GET, HEAD' }); res.end(); return
          }
          const image = this.iconAssets.get(new URL(req.url ?? '/', 'http://localhost').pathname.slice(1))
          if (image === undefined) { res.writeHead(404); res.end(); return }
          res.writeHead(200, { 'content-type': image.contentType, 'cache-control': 'public, max-age=31536000, immutable',
            'x-content-type-options': 'nosniff', 'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; sandbox" })
          res.end(req.method === 'HEAD' ? undefined : image.bytes)
        } })
        return () => { this.webIcons = false; this.bundleMetas.clear(); this.iconAssets.clear(); remove() }
      }, 'plugin-manager: declared icon files')
    })
    for (const name of this.profile.startedBundles) this.protectsManager(name)
    this.outputBytes = (config as Required<Config>).outputBytes
    this.lockWaitMs = (config as Required<Config>).lockWaitMs
    this.inspectTimeoutMs = (config as Required<Config>).inspectTimeoutMs
    this.githubConnectionTimeoutMs = (config as Required<Config>).githubConnectionTimeoutMs
    this.gitTransportTimeoutMs = (config as Required<Config>).gitTransportTimeoutMs
    this.idleTimeoutMs = (config as Required<Config>).idleTimeoutMs
    this.pnpmCommand = (config as Required<Config>).pnpmCommand
    const updateConfig = config as Required<Config>
    this.updateLimits = { timeoutMs: updateConfig.updateTimeoutMs, jsonBytes: updateConfig.updateJsonBytes,
      archiveBytes: updateConfig.updateArchiveBytes, expandedBytes: updateConfig.updateExpandedBytes,
      releasePages: updateConfig.updateReleasePages, download: { ...updateConfig.updateDownload as UpdateLimits['download'],
        source: parseArtifactDownloadChoice(updateConfig.updateDownload.source) } }
    this.updateMetadata = new UpdateMetadata(join(dirname(updateCacheDirectory(this.profile.dir)), 'metadata.json'), {
      indexes: updateConfig.updateIndexes, cacheMs: updateConfig.updateMetadataCacheMs,
      failureBackoffMs: updateConfig.updateMetadataBackoffMs, cacheEntries: updateConfig.updateMetadataCacheEntries,
      timeoutMs: updateConfig.updateTimeoutMs, jsonBytes: updateConfig.updateJsonBytes,
    }, this.abort.signal)
    this.versionListLimit = (config as Required<Config>).versionListLimit
    this.versionLookupConcurrency = (config as Required<Config>).versionLookupConcurrency
    this.configuredRegistries = {
      registry: config.registry === undefined ? null : normalizeRegistry(config.registry),
      fallbackRegistries: (config as Required<Config>).fallbackRegistries.map(normalizeRegistry),
    }
    const required = config as Required<Config>
    this.detail = {
      profile: this.profile, maxDocumentBytes: required.detailMaxBytes, maxImageBytes: required.detailImageMaxBytes,
      npmFileSources: required.detailNpmFileSources, timeoutMs: required.detailFetchTimeoutMs, lifetime: this.abort.signal,
    }
    ctx.effect(() => async () => {
      this.abort.abort()
      await Promise.allSettled([...this.packageOperations])
      await this.updateMetadata.drain()
    }, 'plugin-manager: package cancellation')
    ctx.inject(['appReady'], (ready) => {
      ready.effect(() => {
        let initialTimer: ReturnType<typeof setTimeout> | undefined
        let timer: ReturnType<typeof setInterval> | undefined
        const appReady = ready.get('appReady')
        if (appReady === undefined) throw new Error('Missing application readiness service')
        const remove = appReady.onReady(() => {
          this.applicationReady = true
          if (updateConfig.initialUpdateDelayMs === 0) {
            this.sweepUpdates()
          } else {
            initialTimer = setTimeout(() => {
              initialTimer = undefined
              this.sweepUpdates()
            }, updateConfig.initialUpdateDelayMs)
            initialTimer.unref()
          }
          timer = setInterval(() => { this.sweepUpdates() }, updateConfig.updateIntervalMs)
          timer.unref()
        })
        return () => {
          remove()
          if (initialTimer !== undefined) clearTimeout(initialTimer)
          if (timer !== undefined) clearInterval(timer)
        }
      }, 'plugin-manager: periodic update checks')
    })
    ctx.effect(() => installPluginReference(
      ctx,
      {
        listBundles: names => this.listBundles({ names }),
        readInventory: () => readPluginInventory(ctx, (specifier, parentURL) => this.metaOf(specifier, parentURL)),
        bundleDir: name => resolveBundleDir('dsh', name, this.profile.installAnchor, this.profile.dir),
        profile: this.profile,
      },
    ), 'plugin-manager: plugin references')
    ctx.inject(['connection'], (scope) => {
      scope.effect(() => scope.connection.fetch.register({
        path: DETAIL_FILE_PATH, methods: ['GET'], requestBody: 'buffered', fetch: request => this.serveDetailFile(request),
      }), `plugin-manager: ${DETAIL_FILE_PATH}`)
    })
  }

  /** Read launcher support and process identity before applying installed plugin updates.
   * @returns Process-local identity, readiness and the configured recovery deadline; no launch credentials.
   */
  @Remote
  restartStatus(): { generation: PluginRestartGeneration; supported: boolean; ready: boolean; timeoutMs: number } {
    return { generation: this.restartGeneration, supported: this.profile.restart !== undefined,
      ready: this.applicationReady && !this.restarting && this.packageOperations.size === 0, timeoutMs: this.restartTimeoutMs }
  }

  /** Ask the owning Web launcher to replace the Host; an active installation refuses the request.
   * @param generation Process identity read before the restart request.
   * @returns False for unavailable, stale or busy launches; true once the owning launcher is notified.
   */
  @Remote
  restartAfterUpdate(generation: PluginRestartGeneration): boolean {
    if (generation !== this.restartGeneration || this.profile.restart === undefined) return false
    if (this.restarting) return true
    if (this.restartBundles.size === 0 || this.packageOperations.size !== 0 || this.pendingRequests !== 0) return false
    const agents = this.ownerContext.get('agents')?.list() ?? []
    const jobs = this.ownerContext.get('jobs')
    if (agents.some(agent => agent.status === 'running' || agent.inbox.nextTurn.length > 0 || agent.inbox.nextStep.length > 0)
      || [undefined, ...agents].some(agent => jobs?.list(agent?.id).some(job => job.status === 'running' || job.status === 'stopping'))) return false
    this.restarting = true
    try { this.profile.restart() } catch (error) { this.restarting = false; throw error }
    return true
  }

  /**
   * Restart the owning application after an explicit configuration-recovery action.
   * @param generation - process identity read before the user's restart confirmation.
   * @returns whether the owning launcher accepted the restart; stale or busy requests are refused.
   */
  @Remote
  restartForConfiguration(generation: PluginRestartGeneration): boolean {
    if (generation !== this.restartGeneration || this.profile.restart === undefined || !this.applicationReady) return false
    if (this.restarting) return true
    if (this.packageOperations.size !== 0) return false
    this.restarting = true
    try { this.profile.restart() } catch (error) { this.restarting = false; throw error }
    return true
  }

  /** Check stable GitHub releases for declared bundle sources; a failed source keeps its own diagnostic.
   * @returns Last observed state for each independently updateable bundle.
   */
  @Remote
  async checkBundleUpdates(): Promise<BundleUpdateInfo[]> {
    const bundles = await this.readBundles(false)
    return Promise.all(bundles.filter(bundle => bundle.releaseUpdate !== undefined).map(bundle => this.checkUpdate(bundle.name)))
  }

  /** Persist explicit automatic-installation permission and immediately check when enabled.
   * @param name Bundle with a declared source.
   * @param enabled Whether checked newer versions may install without another action.
   */
  @Remote
  async setBundleAutoUpdate(name: string, enabled: boolean): Promise<void> {
    if (resolveBundleUpdateSource(name, this.profile.installAnchor, this.profile.dir) === undefined || this.protectsManager(name)) {
      throw new ManagementFailure('unknown-plugin')
    }
    await writeAutomaticUpdate(this.profile.dir, name, enabled)
    this.ownerContext.emit('plugin-manager/changed', { reason: 'bundle' })
    if (enabled) this.sweepUpdates()
  }

  /** Recheck a declared release, verify its bytes and install into this profile without changing activation.
   * @param name Independently updateable bundle name; callers cannot supply an asset URL.
   * @param options Pending script keys explicitly approved by the user; automatic updates never supply these.
   * @returns Existing installation diagnostics and restart-required after success.
   */
  @Remote
  updateBundleRelease(name: string, options?: Pick<InstallBundleOptions, 'approvedBuilds'>): Promise<ChangeResult> {
    const pending = this.updateInstalls.get(name)
    if (pending !== undefined) return pending
    const task = this.performUpdate(name, options).finally(() => {
      this.updateInstalls.delete(name)
      this.packageOperations.delete(task)
    })
    this.updateInstalls.set(name, task)
    this.packageOperations.add(task)
    return task
  }

  private updateInfo(name: string): BundleUpdateInfo | undefined {
    const source = resolveBundleUpdateSource(name, this.profile.installAnchor, this.profile.dir)
    if (source === undefined) return undefined
    return { name, repository: source.repository, status: 'unchecked', ...this.knownUpdate(name, source.repository), ...this.updateStates.get(name),
      automatic: readAutomaticUpdates(this.profile.dir)[name] === true, restartRequired: this.restartBundles.has(name) }
  }

  private knownUpdate(name: string, repository: string): Pick<BundleUpdateInfo, 'lastCheckedAt' | 'lastKnownVersion'> {
    const check = this.updateMetadata.previous(repository, name)
    return check === undefined ? {} : { lastCheckedAt: check.checkedAt,
      ...(check.version === undefined ? {} : { lastKnownVersion: check.version }) }
  }

  private checkUpdate(name: string): Promise<BundleUpdateInfo> {
    const pending = this.updateChecks.get(name)
    if (pending !== undefined) return pending
    const task = (async () => {
      const info = this.updateInfo(name)
      if (info === undefined) throw new ManagementFailure('unknown-plugin')
      if (info.restartRequired || info.status === 'installing') return info
      try {
        const source = resolveBundleUpdateSource(name, this.profile.installAnchor, this.profile.dir)
        if (source === undefined) throw new ManagementFailure('unknown-plugin')
        const manifest = bundleManifest(name, this.profile.dir, this.profile.installAnchor)
        const release = await discoverBundleUpdate(name, manifest?.version ?? '', source, this.updateLimits, this.abort.signal, this.updateMetadata)
        const latest = this.updateInfo(name)
        if (latest?.restartRequired || latest?.status === 'installing') return latest
        const state: BundleUpdateInfo = { ...info, ...this.knownUpdate(name, source.repository), status: release === undefined ? 'current' : 'available',
          ...(release === undefined ? {} : { version: release.metadata.version, releaseUrl: release.releaseUrl }) }
        delete state.diagnostic
        delete state.failureStage
        delete state.checkFailure
        delete state.transfer
        delete state.installFailure
        if (release !== undefined && latest?.installFailure?.kind === 'build-blocked' && latest.version === release.metadata.version) {
          state.status = 'error'
          state.failureStage = 'install'
          state.installFailure = latest.installFailure
          if (latest.failureStage === 'install' && latest.diagnostic !== undefined) state.diagnostic = latest.diagnostic
        }
        if (release === undefined) { delete state.version; delete state.releaseUrl }
        this.updateStates.set(name, state)
        return state
      } catch (error) {
        // 旧检查的迟到失败不能覆盖正在安装或等待重启的状态。
        const latest = this.updateInfo(name)
        if (latest?.restartRequired || latest?.status === 'installing') return latest
        const state: BundleUpdateInfo = { ...info, status: 'error', diagnostic: messageOf(error), failureStage: 'metadata',
          checkFailure: { kind: error instanceof UpdateMetadataError ? error.kind : 'invalid-metadata',
            ...(error instanceof UpdateMetadataError && error.retryAt !== undefined ? { retryAt: error.retryAt } : {}) } }
        this.updateStates.set(name, state)
        return state
      }
    })().finally(() => { this.updateChecks.delete(name); this.packageOperations.delete(task) })
    this.updateChecks.set(name, task)
    this.packageOperations.add(task)
    return task
  }

  private async performUpdate(name: string, options?: Pick<InstallBundleOptions, 'approvedBuilds'>): Promise<ChangeResult> {
    let stage: 'metadata' | 'download' | 'install' = 'metadata'
    try {
      const source = resolveBundleUpdateSource(name, this.profile.installAnchor, this.profile.dir)
      if (source === undefined || this.protectsManager(name)) throw new ManagementFailure('unknown-plugin')
      const info = this.updateInfo(name)
      if (info === undefined) throw new ManagementFailure('unknown-plugin')
      this.updateStates.set(name, info)
      const before = bundleManifest(name, this.profile.dir, this.profile.installAnchor)
      if (before?.dsh?.bundle === undefined) throw new ManagementFailure('not-bundle')
      if (this.restartBundles.has(name)) return { target: name, stage: 'install', changed: false, application: 'restart-required' }
      const release = await discoverBundleUpdate(name, before.version ?? '', source, this.updateLimits, this.abort.signal, this.updateMetadata)
      if (release === undefined) {
        const current: BundleUpdateInfo = { ...info, ...this.knownUpdate(name, source.repository), status: 'current' }
        delete current.checkFailure
        delete current.installFailure
        delete current.diagnostic
        delete current.failureStage
        delete current.version
        delete current.releaseUrl
        this.updateStates.set(name, current)
        return { target: name, stage: 'install', changed: false, application: 'applied' }
      }
      const installing: BundleUpdateInfo = { ...info, ...this.knownUpdate(name, source.repository), status: 'installing', version: release.metadata.version, releaseUrl: release.releaseUrl }
      delete installing.diagnostic
      delete installing.failureStage
      delete installing.checkFailure
      delete installing.transfer
      delete installing.installFailure
      this.updateStates.set(name, installing)
      this.ownerContext.emit('plugin-manager/changed', { reason: 'update' })
      stage = 'download'
      const cached = await cacheBundleUpdate(this.profile.dir, release, this.updateLimits, this.abort.signal, (transfer) => {
        if (this.abort.signal.aborted) return
        const state = { ...installing, transfer }
        this.updateStates.set(name, state)
        this.ownerContext.emit('plugin-manager/bundle-update', state)
      })
      stage = 'install'
      this.updateStates.set(name, installing)
      this.ownerContext.emit('plugin-manager/bundle-update', installing)
      const enabled = readProfileManifest('dsh', this.profile.dir).dsh?.profile?.bundles?.includes(name) === true
      const result = await this.install(cached.file, { ...options, enabled }, { name, version: release.metadata.version, before })
      if (result.application === 'restart-required' && result.error === undefined) {
        this.restartBundles.add(name)
        this.updateStates.set(name, { name, repository: source.repository, automatic: readAutomaticUpdates(this.profile.dir)[name] === true,
          status: 'current', version: release.metadata.version, releaseUrl: release.releaseUrl, restartRequired: true })
        this.ownerContext.emit('plugin-manager/changed', { reason: 'install' })
      } else if (result.application === 'failed') {
        this.updateStates.set(name, { ...installing,
          status: 'error', diagnostic: result.error?.diagnostic ?? result.packageResult?.output ?? 'Plugin installation failed', failureStage: 'install', restartRequired: false,
          installFailure: { kind: result.packageResult?.kind ?? 'unknown',
            ...result.pendingBuilds === undefined ? {} : { pendingBuilds: result.pendingBuilds } } })
        this.ownerContext.emit('plugin-manager/changed', { reason: 'update' })
      }
      return result
    } catch (error) {
      const state = this.updateStates.get(name)
      if (!this.abort.signal.aborted && state !== undefined) {
        this.updateStates.set(name, { ...state, status: 'error', diagnostic: messageOf(error), failureStage: stage,
          ...(stage !== 'metadata' ? {} : { checkFailure: { kind: error instanceof UpdateMetadataError ? error.kind : 'invalid-metadata',
            ...(error instanceof UpdateMetadataError && error.retryAt !== undefined ? { retryAt: error.retryAt } : {}) } }) })
        this.ownerContext.logger.warn(`Plugin update ${stage} failed (${name})`, error)
        this.ownerContext.emit('plugin-manager/changed', { reason: 'update' })
      }
      return { target: name, stage: 'install', changed: false, application: this.abort.signal.aborted ? 'cancelled' : 'failed', error: managementError(error) }
    }
  }

  /**
   * Install a verified archive supplied by the bundle's declared independent updater.
   * The installation manifest authorizes the updater; the profile owns the successor.
   * @param manager - Updater package declared by the installation-owned bundle.
   * @param name - Custom bundle to replace without changing its activation.
   * @param version - Exact version expected in the verified archive.
   * @param archive - Retained local npm tarball verified by the updater.
   * @returns The shared installation outcome, with restart required after success.
   */
  async installManagedUpdate(manager: string, name: string, version: string, archive: string): Promise<ChangeResult> {
    const before = bundleManifest(name, this.profile.dir, this.profile.installAnchor)
    // 更新声明来自安装包；官方 npm 后继包不必携带 AutoFlow 的管理字段。
    if (this.protectsManager(name)
      || resolveBundleUpdateManager(name, this.profile.installAnchor, this.profile.dir) !== manager || before?.dsh?.bundle === undefined) {
      throw new ManagementFailure('unknown-plugin')
    }
    if (this.restartBundles.has(name)) throw new Error('Restart before installing another bundle update')
    await validateBundleArchive(archive, name, version, this.updateLimits, this.abort.signal)
    const enabled = readProfileManifest('dsh', this.profile.dir).dsh?.profile?.bundles?.includes(name) === true
    const result = await this.install(archive, { enabled }, { name, version, before })
    if (result.application === 'restart-required' && result.error === undefined) {
      this.restartBundles.add(name)
      this.managedUpdateVersions.set(name, { currentVersion: before.version, version })
      this.ownerContext.emit('plugin-manager/changed', { reason: 'update' })
    }
    return result
  }

  /** Read an independent update awaiting restart, including after its updater is reactivated.
   * @param name - Managed custom bundle package name.
   * @returns Active and installed versions while restart is pending, or undefined.
   */
  managedUpdateStatus(name: string): {
    currentVersion: string | undefined
    installedVersion: string
    restartRequired: true
  } | undefined {
    const versions = this.managedUpdateVersions.get(name)
    return versions === undefined ? undefined : {
      currentVersion: versions.currentVersion, installedVersion: versions.version, restartRequired: true,
    }
  }

  private sweepUpdates(): void {
    if (this.abort.signal.aborted || this.updateSweep !== undefined) return
    const task = (async () => {
      const states = await this.checkBundleUpdates()
      for (const state of states) {
        if (this.abort.signal.aborted) break
        if (readAutomaticUpdates(this.profile.dir)[state.name] === true && state.status === 'available' && !state.restartRequired) await this.updateBundleRelease(state.name)
      }
      if (states.length > 0 && !this.abort.signal.aborted) this.ownerContext.emit('plugin-manager/changed', { reason: 'bundle' })
    })().catch((error: unknown) => {
      if (!this.abort.signal.aborted) this.ownerContext.logger.warn('Plugin update check failed', error)
    }).finally(() => { this.updateSweep = undefined; this.packageOperations.delete(task) })
    this.updateSweep = task
    this.packageOperations.add(task)
  }

  /**
   * Read a bundle's long description: the Markdown file its locale `meta.detail` names in `language`, otherwise its
   * README. An installed bundle is read from its directory without network access; an official bundle the installation
   * offers before it is installed is read from the npm file CDNs at its offered version. Nothing is cached.
   * @param name - the bundle's package name, as `listBundles()` lists it.
   * @param language - the display language, such as `zh-CN`; documents fall back through its prefixes to English.
   * @param options - `npmFileSources` names npm file CDNs to ask first for an offered bundle, in order, such as the one
   *   a Client measured as fastest; configured CDNs it omits follow, and CDNs that are not configured are not asked.
   * @returns the document with its origin and path, or `none`.
   * @throws {RemoteError} `plugin-manager/unknown-bundle`, `plugin-manager/invalid-language`, or
   *   `plugin-manager/detail-unavailable`.
   */
  @Remote
  async readBundleDetail(name: string, language: string, options?: { npmFileSources?: NpmFileSource[] }): Promise<BundleDetail> {
    return await readBundleDocument(await this.listedBundle(name), language, options?.npmFileSources ?? [], this.detail)
  }

  private async listedBundle(name: string): Promise<BundleInfo> {
    const [bundle] = await this.listBundles({ names: [name] })
    if (bundle === undefined) throw new RemoteError('plugin-manager/unknown-bundle', `No such bundle: ${name}`, { name })
    return bundle
  }

  /**
   * Answer `GET ${DETAIL_FILE_PATH}?bundle=<name>&document=<path>&path=<destination>[&sources=<cdn>,...]` with one image
   * beside a bundle document; `sources` names npm file CDNs to ask first for an offered bundle, as `readBundleDetail` does.
   */
  private async serveDetailFile(request: Request): Promise<Response> {
    const params = new URL(request.url).searchParams
    const [bundle, document, path] = [params.get('bundle'), params.get('document'), params.get('path')]
    // Images are read again on every request, so a reinstalled bundle shows its own.
    const cache = 'no-store'
    if (bundle === null || document === null || path === null) return detailImageResponse('invalid', cache)
    try {
      const image = await readBundleImage(await this.listedBundle(bundle), document, path, params.get('sources')?.split(',') ?? [], this.detail)
      return detailImageResponse(image, cache)
    } catch (error) {
      const failure = remoteErrorOf(error)
      if (failure?.code === 'plugin-manager/unknown-bundle') return detailImageResponse(undefined, cache)
      if (failure?.code === 'plugin-manager/detail-unavailable') return detailImageResponse(failure.details.reason, cache)
      throw error
    }
  }

  /** Read exact plugin-version exemptions saved in this profile.
   * @returns Accepted package-name@version keys with the runtime versions they may run on, and any
   * record or file problem the reader rejected, which the caller reports instead of failing.
   */
  @Remote
  listVersionExemptions(): { exemptions: Record<string, string[]>; warnings: string[] } {
    const { exemptions, warnings } = readProfileCompatibility(this.profile.dir)
    return { exemptions, warnings }
  }

  /** Grant or revoke one exact plugin/runtime exemption and reevaluate live plugins.
   * @param packageVersion Exact manifest package name followed by @ and its version; never an installation spec or alias.
   * @param runtimeVersion Exact current DSH version for grants; revocation may name a previous runtime.
   * @param enabled Whether to grant rather than revoke the exemption.
   * @param acceptRisk Required true for grants after the user accepts possible crashes and data loss.
   * @returns Saved and runtime outcomes. Startup-only profiles require restart.
   */
  @Remote
  setVersionExemption(packageVersion: string, runtimeVersion: string, enabled: boolean, acceptRisk?: boolean): Promise<ChangeResult> {
    return this.change(result => this.configure(async () => {
      await setProfileVersionExemption(this.profile.dir, packageVersion, runtimeVersion, enabled, acceptRisk === true)
      Object.assign(result, await this.reload())
    }), { stage: 'enable', target: packageVersion, enabled }, 'bundle', exemptionOperationIdentity(packageVersion, runtimeVersion))
  }

  /** Read current plugins, including why a row cannot be changed through the profile patch.
   * Concurrent callers share an enumeration until it settles or inventory changes; each receives an owned snapshot.
   * @returns Current runtime entries with persistent patch targets.
   * @throws {PluginManagerError} `PLUGIN_MANAGER_PROFILE_READ_FAILED` to in-process callers when the profile patches
   *   cannot be read; Remote callers receive `gateway/internal`.
   */
  @Remote
  async listPlugins(): Promise<PluginInfo[]> {
    this.abort.signal.throwIfAborted()
    if (this.pluginListing === undefined) {
      const pending = this.readPlugins().finally(() => {
        if (this.pluginListing === pending) this.pluginListing = undefined
      })
      this.pluginListing = pending
    }
    const snapshot = await this.pluginListing
    this.abort.signal.throwIfAborted()
    return structuredClone(snapshot)
  }

  private async readPlugins(): Promise<PluginInfo[]> {
    const rows = readProfileState(() => flatten(composeEntries([readProfilePatches('dsh', this.profile)])))
    const snapshot = await readPluginInventory(this.ctx, (specifier, parentURL) => this.metaOfAsync(specifier, parentURL))
    this.abort.signal.throwIfAborted()
    const entriesById = new Map([...this.ctx.loader.entries()].map(row => [row.id, row]))
    const rowsById = new Map<string, typeof rows>()
    for (const row of rows) {
      if (typeof row.id !== 'string') continue
      const list = rowsById.get(row.id)
      if (list === undefined) rowsById.set(row.id, [row])
      else list.push(row)
    }
    return snapshot.entries.map((entry) => {
      const actual = entriesById.get(entry.entryId)
      const actualId = typeof actual?.options.id === 'string' ? actual.options.id : undefined
      const candidates = actualId === undefined ? [] : (rowsById.get(actualId) ?? [])
      const candidate = candidates[0]
      if (PROTECTED_PLUGINS.has(entry.moduleName) || entry.entryId === this.ownerEntryId) {
        return { ...entry, readOnlyReason: 'management-required' as const }
      }
      if (candidate === undefined || candidates.length > 1 || candidate.name !== entry.moduleName
        || actual?.parent.tree.ctx.fiber.entry?.id !== 'include') {
        return { ...entry, readOnlyReason: 'unaddressable' as const }
      }
      return { ...entry, patchId: candidate.id }
    })
  }

  /** Read installed, installation-provided, and offline Official catalog bundles, plus selected non-bundle names.
   * A dependency without a bundle patch is listed, as a `not-bundle` problem, only while it is selected.
   * New and unfinished inventory reads reject once the service is disposed.
   * Concurrent callers share an enumeration until it settles or inventory changes; each receives an owned snapshot.
   * @param options - `names` limits the listing to those packages; absent, every bundle.
   * @returns Package versions, manifest descriptions, the installable spec of profile dependencies, rows, optional
   * display metadata, activation selections, whether the installation offers the bundle, and removal availability.
   * @throws {PluginManagerError} `PLUGIN_MANAGER_PROFILE_READ_FAILED` to in-process callers when a profile or
   *   installation manifest cannot be read; Remote callers receive `gateway/internal`.
   */
  @Remote
  async listBundles(options?: ListBundlesOptions): Promise<BundleInfo[]> {
    this.abort.signal.throwIfAborted()
    if (options?.names !== undefined) return this.listSelectedBundles(new Set(options.names))
    if (this.bundleListing === undefined) {
      const pending = this.readBundles(true)
        .then(bundles => bundles.map((bundle) => {
          const target = updateRefusal(bundle, bundle.name)
          return typeof target === 'string' ? bundle : { ...bundle, update: target.kind }
        }))
        .finally(() => {
          if (this.bundleListing === pending) this.bundleListing = undefined
        })
      this.bundleListing = pending
    }
    const snapshot = await this.bundleListing
    this.abort.signal.throwIfAborted()
    return structuredClone(snapshot)
  }

  private async listSelectedBundles(only: ReadonlySet<string>): Promise<BundleInfo[]> {
    const bundles = await this.readBundles(true, only)
    this.abort.signal.throwIfAborted()
    return bundles.map((bundle) => {
      const target = updateRefusal(bundle, bundle.name)
      return typeof target === 'string' ? bundle : { ...bundle, update: target.kind }
    })
  }

  /** Read update-eligible rows for named bundle references without loading unrelated bundles. */
  private async listing(only?: ReadonlySet<string>): Promise<BundleInfo[]> {
    return (await this.readBundles(true, only)).map((bundle) => {
      const target = updateRefusal(bundle, bundle.name)
      return typeof target === 'string' ? bundle : { ...bundle, update: target.kind }
    })
  }

  /**
   * Read display metadata through {@link metas}.
   * @param specifier - configured plugin module or bundle package name.
   * @param parentURL - resolution base of the Loader tree or bundle that names it.
   * @returns the display metadata or its diagnostic; undefined without `ctx.pluginPackages`, for a request that names
   *   no package, or when the package declares none.
   */
  private metaOf(specifier: string, parentURL: string): PluginLocalizedMeta | undefined {
    const packages = this.ctx.get('pluginPackages')
    if (packages === undefined) return undefined
    if (packages.resolution !== this.metasResolution) {
      this.metas.clear()
      this.bundleMetas.clear()
      this.metasResolution = packages.resolution
    }
    const key = JSON.stringify([specifier, parentURL])
    if (this.metas.has(key)) return this.metas.get(key)
    const meta = packages.metaOf(specifier, parentURL)
    if (meta?.error === undefined) this.metas.set(key, meta)
    return meta
  }

  private async metaOfAsync(specifier: string, parentURL: string): Promise<PluginLocalizedMeta | undefined> {
    const packages = this.ctx.get('pluginPackages')
    if (packages === undefined) return undefined
    if (packages.resolution !== this.metasResolution) {
      this.metas.clear()
      this.bundleMetas.clear()
      this.metasResolution = packages.resolution
    }
    const key = JSON.stringify([specifier, parentURL])
    if (this.metas.has(key)) return this.metas.get(key)
    const resolution = packages.resolution
    const meta = await packages.metaOfAsync(specifier, parentURL)
    if (meta?.error === undefined && this.ctx.get('pluginPackages')?.resolution === resolution) {
      this.metas.set(key, meta)
    }
    return meta
  }

  /** Read and cache bundle/row display metadata and its icon bytes until inventory or resolution changes. */
  private async bundleMetaOfAsync(
    specifier: string,
    parentURL: string,
    icons: Map<string, PluginIcon>,
    iconURL: (image: PluginIcon) => string,
  ): Promise<PluginLocalizedMeta | undefined> {
    const packages = this.ctx.get('pluginPackages')
    if (packages === undefined) return readPluginMetaAsync(specifier, parentURL, iconURL)
    if (packages.resolution !== this.metasResolution) {
      this.metas.clear()
      this.bundleMetas.clear()
      this.metasResolution = packages.resolution
    }
    const key = JSON.stringify([specifier, parentURL, this.webIcons])
    const cached = this.bundleMetas.get(key)
    if (cached !== undefined) {
      for (const [url, image] of cached.icons) icons.set(url, image)
      return cached.meta
    }
    const revision = this.inventoryRevision
    const webIcons = this.webIcons
    const resolution = packages.resolution
    const recorded: (readonly [string, PluginIcon])[] = []
    const captureIconURL = (image: PluginIcon): string => {
      const url = iconURL(image)
      if (webIcons) recorded.push([url, image])
      return url
    }
    const meta = await readPluginMetaAsync(specifier, parentURL, captureIconURL)
    if (meta?.error === undefined && revision === this.inventoryRevision && webIcons === this.webIcons
      && this.ctx.get('pluginPackages')?.resolution === resolution) {
      this.bundleMetas.set(key, { meta, icons: recorded })
    }
    return meta
  }

  /** Bundle inventory before update eligibility; release checks skip localized display metadata.
   * Disposal prevents subsequent feature-config initialization and icon publication.
   */
  private async readBundles(
    displayMetadata: boolean,
    only?: ReadonlySet<string>,
  ): Promise<Omit<BundleInfo, 'update'>[]> {
    this.abort.signal.throwIfAborted()
    const revision = this.inventoryRevision
    const icons = new Map<string, PluginIcon>()
    const iconURL = (image: PluginIcon): string => {
      if (!this.webIcons) return `data:${image.contentType};base64,${image.bytes.toString('base64')}`
      const extension = image.contentType === 'image/svg+xml' ? 'svg' : image.contentType.slice('image/'.length)
      const url = `plugin-icons/${createHash('sha256').update(image.bytes).digest('hex')}.${extension}`
      icons.set(url, image)
      return url
    }
    const { manifest, exemptions, installation } = readProfileState(() => ({
      manifest: readProfileManifest('dsh', this.profile.dir),
      exemptions: readProfileVersionExemptions(this.profile.dir),
      installation: JSON.parse(readFileSync(this.profile.installAnchor, 'utf8')) as InstallationManifest,
    }))
    const selected = bundleSelection(manifest)
    const recorded = manifest.dependencies ?? {}
    const dependencies = Object.keys(recorded)
    const catalog = new Map(OFFICIAL_ON_DEMAND_CATALOG.map(entry => [entry.packageName, entry]))
    const names = [...new Set([...selected, ...dependencies, ...Object.keys(installation.dependencies ?? {}), ...catalog.keys()])]
      .filter(name => only?.has(name) ?? true)
    const runtimeVersion = getDshRuntimeVersion()
    // Build the live Loader entry table once for all bundles instead of rescanning per bundle.
    const live = new Map<string, { entryId: PluginEntryId; baseUrl: string | undefined }>()
    for (const entry of this.ctx.loader.entries()) {
      /* v8 ignore next -- the Loader gives every entry an id before it is listed */
      if (typeof entry.options.id === 'string') live.set(entry.options.id, {
        entryId: pluginEntryId(entry.id), baseUrl: entry.parent.tree.ctx.baseUrl,
      })
    }
    const readOne = async (name: string): Promise<Omit<BundleInfo, 'update'> | undefined> => {
      this.abort.signal.throwIfAborted()
      const installed = dependencies.includes(name)
      const optional = OPTIONAL_BUNDLES.some(bundle => bundle === name)
      const enabled = selected.includes(name)
      const shipped = Object.hasOwn(installation.dependencies ?? {}, name)
      const offered = catalog.get(name)
      const official = optional || offered !== undefined
      let target: Pick<BundleInfo, 'installTarget'> = {}
      let targetError: ManagementError | undefined
      if (offered !== undefined) {
        try { target = { installTarget: officialBundleInstallTarget(name, this.profile.installAnchor, runtimeVersion) } }
        catch (error) { targetError = managementError(error) }
      }
      const catalogMeta = offered === undefined ? {} : { meta: offered.meta }
      if (offered !== undefined && !installed && !shipped) {
        let platformError: ManagementError | undefined
        try { assertBundlePlatform(offered.platforms, process.platform) }
        catch (error) { platformError = managementError(error) }
        const error = platformError ?? targetError ?? (enabled ? { code: 'not-bundle' as const } : undefined)
        return { name, official, availability: 'missing', ...catalogMeta, ...target, enabled, installed, optional,
          ...platformError?.code === 'unsupported-platform' ? { listedByDefault: false } : {},
          removable: enabled, rows: [], overrides: [],
          ...error === undefined ? {} : { error } }
      }
      // Installation-owned copies remain protected even if a profile also declares their names.
      const owned = installed && !shipped
      const removable = owned || (enabled && !installed && !shipped)
      const sourceOf = (packageName?: string): { source?: string } =>
        owned ? { source: dependencySpec(name, recorded[name] as string, this.profile.dir, packageName) } : {}
      const readOnlyReason = this.protectsManager(name) ? 'management-required' as const : undefined
      let availability: BundleInfo['availability'] = 'missing'
      let version: string | undefined
      let meta: BundleInfo['meta']
      let releaseUpdate: BundleInfo['releaseUpdate']
      let listing: Pick<BundleInfo, 'listedByDefault'> = {}
      try {
        const dir = resolveBundleDir('dsh', name, this.profile.installAnchor, this.profile.dir)
        const manifest = readProfileManifest('dsh', dir)
        const info = manifest.dsh?.bundle?.patch === undefined ? undefined : manifest
        availability = shipped ? 'installation' : 'profile'
        if (info === undefined) {
          if (enabled || offered !== undefined) {
            return { name, official, availability, ...catalogMeta, ...target,
              ...sourceOf(), enabled, installed, optional, removable: removable && readOnlyReason === undefined,
              ...(readOnlyReason === undefined ? {} : { readOnlyReason }), error: targetError ?? { code: 'not-bundle' }, rows: [], overrides: [] }
          }
          return undefined
        }
        version = info.version
        const listedByDefault = info.dsh?.bundle?.listedByDefault
        const listingDiagnostic = listedByDefault === undefined || typeof listedByDefault === 'boolean'
          ? undefined : 'dsh.bundle.listedByDefault must be a boolean'
        if (typeof listedByDefault === 'boolean') listing = { listedByDefault }
        releaseUpdate = this.updateInfo(name)
        // Updates still target the profile copy, even if today's Host selected the shipped one.
        const installedDir = shipped && installed
          ? resolveBundleDir('dsh', name, this.profile.installAnchor, this.profile.dir, undefined, 'management')
          : dir
        const incompatibleProfileVersion = installedDir === dir ? undefined : readProfileManifest('dsh', installedDir).version
        const manifestPath = join(dir, 'package.json')
        const updateManager = resolveBundleUpdateManager(name, this.profile.installAnchor, this.profile.dir)
        if (displayMetadata) {
          meta = offered?.meta ?? await this.bundleMetaOfAsync(name, pathToFileURL(manifestPath).href, icons, iconURL)
        }
        if (displayMetadata && listingDiagnostic !== undefined) {
          meta = { ...meta, error: meta?.error === undefined ? listingDiagnostic : `${meta.error}; ${listingDiagnostic}` }
        }
        this.abort.signal.throwIfAborted()
        // 独立更新只替换实现；随应用提供的自定义图标继续由安装目录持有。
        if (displayMetadata && updateManager !== undefined && Object.hasOwn(installation.dependencies ?? {}, name)) {
          const shippedDir = resolveBundleDir('dsh', name, this.profile.installAnchor, dirname(this.profile.installAnchor))
          const shippedMeta = await this.bundleMetaOfAsync(name, pathToFileURL(join(shippedDir, 'package.json')).href, icons, iconURL)
          this.abort.signal.throwIfAborted()
          if (shippedMeta?.icon !== undefined) meta = { ...meta, icon: shippedMeta.icon }
        }
        // 静态展示和更新来源可供修复使用；不兼容插件仍不得初始化功能配置或加载代码。
        const compatibility = evaluatePluginCompatibility(info, exemptions)
        if (compatibility !== undefined && !compatibility.exempted) throw new ManagementFailure('incompatible-version', [incompatiblePlugin(compatibility)])
        // 待重启时继续展示旧选择，只有下一次启动才迁移新版功能文件。
        const selections = info.dsh?.bundle?.featureConfig !== undefined && !this.restartBundles.has(name)
          ? readBundleFeatureConfig(this.profile.dir, dir, name, info.dsh.bundle).features : undefined
        const features: BundleFeatureInfo[] = declaredFeatures(info, this.bundleRows(name)).map((feature) => {
          const image = readPluginIcon(feature.icon, manifestPath)
          return { ...feature, ...(image === undefined ? {} : { icon: iconURL(image) }),
            enabled: selections?.[feature.id] ?? readPluginFeatureEnabled(this.profile.patchPath, feature.rowId, feature.defaultEnabled) }
        })
        const examples = declaredExamples(info)
        let platformError: ManagementError | undefined
        try { assertBundlePlatform(info.dsh?.bundle?.platforms, process.platform) }
        catch (error) { platformError = managementError(error) }
        if (platformError?.code === 'unsupported-platform') listing = { listedByDefault: false }
        const error = platformError ?? targetError
        return { name, official, availability, ...listing, ...target, ...(version === undefined ? {} : { version }),
          ...incompatibleProfileVersion === undefined ? {} : { incompatibleProfileVersion },
          ...updateManager === undefined ? {} : { updateManager },
          ...releaseUpdate === undefined ? {} : { releaseUpdate },
          ...(info.description === undefined || info.description === '' ? {} : { description: info.description }),
          ...meta === undefined ? {} : { meta },
          ...sourceOf(info.name), enabled, installed, optional, removable: removable && readOnlyReason === undefined,
          ...(readOnlyReason === undefined ? {} : { readOnlyReason }),
          ...await this.declaredRows(name, info, icons, iconURL, displayMetadata, live),
          ...(features.length === 0 ? {} : { features }),
          ...(examples.length === 0 ? {} : { examples }),
          ...error === undefined ? {} : { error } }
      } catch (error) {
        this.abort.signal.throwIfAborted()
        if (enabled || installed || optional || offered !== undefined) {
          return { name, official, availability, ...listing, ...catalogMeta, ...target, ...(version === undefined ? {} : { version }),
            ...meta === undefined ? {} : { meta },
            ...releaseUpdate === undefined ? {} : { releaseUpdate },
            ...sourceOf(), enabled, installed, optional, removable: removable && readOnlyReason === undefined,
            ...(readOnlyReason === undefined ? {} : { readOnlyReason }),
            error: targetError ?? managementError(error), rows: [], overrides: [] }
        }
        return undefined
      }
    }
    const bundles = (await Promise.all(names.map(readOne)))
      .filter((bundle): bundle is Omit<BundleInfo, 'update'> => bundle !== undefined)
    this.abort.signal.throwIfAborted()
    // 一次完整列表替换资源表，避免反复刷新累积旧图标；未启用的组合包也拥有图标。
    if (displayMetadata) {
      if (only === undefined && revision === this.inventoryRevision) this.iconAssets = icons
      // A superseded read still returns its snapshot; retain those URLs until the next fresh inventory.
      else for (const [url, image] of icons) this.iconAssets.set(url, image)
    }
    return bundles.map(bundle => this.restartBundles.has(bundle.name) ? { ...bundle, restartRequired: true } : bundle)
  }

  /** Read the registries this manager asks: the configured first one, its fallbacks in order, and what pnpm's own configuration names.
   * @returns The registries in pnpm's comparison form; null is the one pnpm's own configuration names, `resolved` as pnpm reads it now.
   */
  @Remote
  async registries(): Promise<PluginRegistries> {
    return {
      ...this.configuredRegistries, fallbackRegistries: [...this.configuredRegistries.fallbackRegistries],
      resolved: await readProfileRegistry(this.profile.dir, {
        ...this.profile.packageManager ?? { command: this.pnpmCommand }, timeoutMs: this.inspectTimeoutMs,
      }),
    }
  }

  /** Read what a spec names before installing it.
   * @param spec One package spec: a registry name, an absolute path, a git address, or a tarball.
   * @param options The registry asked first.
   * @param signal Ends a registry lookup early.
   * @returns The package the spec names, or why it is refused.
   */
  @Remote
  async inspect(spec: string, options?: InspectOptions, signal?: AbortSignal): Promise<PluginSpecInspection> {
    let parsed
    try {
      parsed = parseInstallSpec(spec)
    } catch (error) {
      /* v8 ignore next 2 -- parseInstallSpec throws nothing but its own refusal */
      if (!(error instanceof InvalidInstallSpecError)) throw error
      return refused('invalid-spec', error.reason)
    }
    const manifest = readProfileManifest('dsh', this.profile.dir)
    const installation = JSON.parse(readFileSync(this.profile.installAnchor, 'utf8')) as InstallationManifest
    const known = new Set([
      ...bundleSelection(manifest), ...Object.keys(manifest.dependencies ?? {}), ...Object.keys(installation.dependencies ?? {}),
    ])
    const plan = registryPlan(options?.registry, await this.registries())
    const registry = plan[0] as Registry
    switch (parsed.kind) {
      case 'git': return { status: 'accepted', kind: 'git', bundle: null, registry, host: parsed.host }
      case 'tarball':
        if (parsed.path !== undefined && !existsSync(parsed.path)) return refused('not-a-package', 'the tarball does not exist')
        return { status: 'accepted', kind: 'tarball', bundle: null, registry, ...parsed.host === undefined ? {} : { host: parsed.host } }
      case 'path': {
        if (!existsSync(parsed.path)) return refused('not-a-package', 'the path does not exist')
        let read: object
        try {
          read = JSON.parse(await readFile(join(parsed.path, 'package.json'), 'utf8')) as object
        } catch (error) {
          return refused('not-a-package', `no readable package.json at the path: ${messageOf(error)}`)
        }
        const inspection = inspectionOf('path', read, registry)
        if (inspection.name === undefined) return refused('not-a-package', 'the package.json names no package')
        if (known.has(inspection.name)) return refused('already-installed', `${inspection.name} is already installed`)
        if (!inspection.bundle) return refused('not-a-bundle', `${inspection.name} declares no dsh.bundle`)
        return inspection
      }
      case 'registry': {
        if (known.has(parsed.name)) return refused('already-installed', `${parsed.name} is already installed`)
        const asked = await this.askRegistries(spec.trim(), INSPECT_FIELDS, plan, parsed, signal)
        const registries = asked.attempts.map(attempt => attempt.registry)
        if (asked.status === 'refused') return { status: 'refused', problem: asked.problem, reason: asked.reason, registries }
        // pnpm prints a range's highest match as one object; npm's array of every match is read by its last entry.
        const latest: unknown = Array.isArray(asked.answer) ? asked.answer.at(-1) : asked.answer
        if (typeof latest !== 'object' || latest === null) return { status: 'refused', problem: 'unknown', reason: 'pnpm view answered no package', registries }
        const inspection = inspectionOf('registry', latest, asked.registry)
        const named = inspection.name === undefined ? { ...inspection, name: parsed.name } : inspection
        if (!named.bundle) return { status: 'refused', problem: 'not-a-bundle', reason: `${named.name} declares no dsh.bundle`, registries }
        return named
      }
    }
  }

  /** Read the published versions newer than an installed registry package's version, from the first registry that answers.
   * Official bundles follow the DSH version and are not listed.
   * @param name Installed profile dependency name.
   * @param options The registry asked first; absent, the one the package was installed from in this process, else the configured one.
   * @param signal Ends the lookups early.
   * @returns At most `versionListLimit` newer versions, newest first, with their tags, deprecation, bundle declaration,
   * and DSH compatibility, and the registry that answered; or why no list could be read, with every registry asked.
   */
  @Remote
  async listVersions(name: string, options?: ListVersionsOptions, signal?: AbortSignal): Promise<PluginVersionList> {
    const target = updateRefusal((await this.listing(new Set([name]))).find(bundle => bundle.name === name), name)
    if (typeof target === 'string') return { status: 'refused', problem: 'not-updatable', reason: target, attempts: [] }
    if (target.kind === 'git') return { status: 'refused', problem: 'not-updatable', reason: `${name} is installed from Git, which lists no versions`, attempts: [] }
    const plan = registryPlan(this.registryFor(name, options?.registry), await this.registries())
    const listing = await this.askRegistries(name, VERSION_LIST_FIELDS, plan, target.parsed, signal)
    if (listing.status === 'refused') return listing
    let newer
    try { newer = newerVersions(listing.answer, target.installed) }
    catch (error) { return { status: 'refused', problem: 'unknown', reason: messageOf(error), attempts: listing.attempts } }
    const listed = newer.slice(0, this.versionListLimit)
    const exemptions = readProfileVersionExemptions(this.profile.dir)
    const looked = await mapConcurrent(listed, this.versionLookupConcurrency, async (published) => {
      const spec = `${name}@${published.version}`
      const answer = await this.askRegistries(spec, VERSION_FIELDS, [listing.registry], { kind: 'registry', spec, name }, signal)
      if (answer.status === 'refused') return answer
      const facts = versionFacts(answer.answer, name, published.version)
      let compatibility
      try { compatibility = evaluatePluginCompatibility(facts.manifest, exemptions) }
      catch (error) { return { status: 'refused' as const, problem: 'unknown' as const, reason: messageOf(error), attempts: answer.attempts } }
      const version: PluginVersion = {
        ...published, bundle: facts.bundle, ...facts.deprecated === undefined ? {} : { deprecated: facts.deprecated },
        ...compatibility === undefined || compatibility.exempted ? {} : { incompatible: incompatiblePlugin(compatibility) },
      }
      return { status: 'read' as const, version }
    }, answer => answer.status === 'refused')
    const versions: PluginVersion[] = []
    for (const answer of looked) {
      /* v8 ignore next -- a lookup stops the rest only by refusing, which returns below */
      if (answer === undefined) continue
      if (answer.status === 'refused') return { ...answer, attempts: [...listing.attempts.slice(0, -1), ...answer.attempts] }
      versions.push(answer.version)
    }
    return {
      status: 'listed', installed: target.installed, registry: listing.registry, attempts: listing.attempts,
      versions, omitted: newer.length - listed.length,
    }
  }

  /**
   * Replace an installed bundle with a newer version. A registry copy updates to `name@version`, checked on the registry
   * first: it must exist, declare a bundle, and accept the running DSH version, or nothing changes. A Git copy updates
   * to the Git spec `options.spec` names, which must pin a full commit of the repository directory the copy came from;
   * with HMR, a network failure or timeout reaching its repository stops the update before anything changes. pnpm reads
   * a Git package only while installing it, so its bundle and compatibility are checked then. Either target
   * installation is undone, profile files and modules included, before its bundle loads unless it installs `name` at
   * `version`. With HMR the installed version is removed, so its plugins stop, and the target is installed with the same
   * selection; when that installation fails or is cancelled, the removed version is installed again: a registry copy
   * from the registry it came from, a Git copy from its saved spec. Without HMR the target is installed over the running
   * version and the result reports the restart.
   * @param name Installed profile dependency name.
   * @param version Exact version newer than the installed one.
   * @param options The registry asked first, as for `listVersions`; the Git spec of `version`, required for and accepted
   * only by a bundle `listBundles` lists with `update: 'git'`; the request id naming the progress and the target
   * installation's logs and cancellation; and the pending build scripts to allow, saved before anything is removed.
   * @returns The versions, the last step that ran with its result, and the reinstallation when one ran.
   */
  @Remote
  async updateBundle(name: string, version: string, options?: UpdateBundleOptions): Promise<PluginUpdateResult> {
    if (this.abort.signal.aborted) return {
      from: '', to: version, step: 'check',
      result: { changed: false, application: 'failed', stage: 'install', target: name, error: managementError(this.abort.signal.reason) },
    }
    const requestId = options?.requestId
    const announce = (step: PluginUpdateStep): void => {
      if (requestId !== undefined) this.ownerContext.emit('plugin-manager/update-state', { requestId, step })
    }
    announce('checking')
    const target = updateRefusal((await this.listing(new Set([name]))).find(item => item.name === name), name)
    const from = typeof target === 'string' ? '' : target.installed
    const refusedBefore = (error: ManagementError): PluginUpdateResult => ({
      from, to: version, step: 'check',
      result: { changed: false, application: 'failed', stage: 'install', target: name, error },
    })
    if (typeof target === 'string') return refusedBefore({ code: 'invalid-spec', diagnostic: target })
    const { bundle } = target
    if (semver.valid(version) === null || !semver.gt(version, from)) {
      return refusedBefore({ code: 'invalid-spec', diagnostic: `${version} is not a version newer than the installed ${from}` })
    }
    const planned = target.kind === 'git'
      ? this.planGitUpdate(name, target.origin, options)
      : await this.checkRegistryUpdate(name, version, options)
    if ('code' in planned) return refusedBefore(planned)
    const { spec, registry, saveExact } = planned
    const { enabled } = bundle
    const approved = options?.approvedBuilds
    // The approval is saved before anything is removed: `pnpm remove` drops the undecided entries it would decide.
    const approve = async (): Promise<ManagementError | undefined> => {
      if (approved === undefined) return undefined
      try {
        await withFileLock(join(this.profile.dir, 'package.json'), async () => {
          // A manager disposed while the update was checked writes nothing.
          this.abort.signal.throwIfAborted()
          await approveBuilds(this.profile.dir, approved)
        }, { waitMs: this.lockWaitMs })
      }
      catch (error) { return managementError(error) }
      return undefined
    }
    // A lock timeout or disposal rejects instead of reporting; it reads as the failed step it is.
    const settled = (stage: ChangeResult['stage'], target: string, operation: Promise<ChangeResult>): Promise<ChangeResult> =>
      operation.catch((error: unknown) => ({ changed: false, application: 'failed', stage, target, error: managementError(error) }))
    const installTarget = async (): Promise<ChangeResult> => {
      const result = await settled('install', spec, this.installBundle(spec, {
        saveExact, enabled, expected: { name, version },
        ...registry === undefined ? {} : { registry }, ...requestId === undefined ? {} : { requestId },
      }))
      return approved === undefined ? result : { ...result, approvedBuilds: approved }
    }
    if (this.ownerContext.get('hmr') === undefined) {
      const refusal = await approve()
      if (refusal !== undefined) return refusedBefore(refusal)
      announce('installing')
      return { from, to: version, step: 'install', result: await installTarget() }
    }
    // A Git host that cannot be reached would fail the target and the reinstallation alike, so nothing is removed.
    const unreachable = target.kind === 'git' ? await this.gitHostUnreachable(spec) : undefined
    if (unreachable !== undefined) {
      return {
        from, to: version, step: 'check',
        result: {
          changed: false, application: 'failed', stage: 'install', target: name, failedAt: 'spec-host', packageResult: unreachable,
          error: { code: 'operation-error', diagnostic: unreachable.output },
        },
      }
    }
    const refusal = await approve()
    if (refusal !== undefined) return refusedBefore(refusal)
    // The removed version is installed again where it came from, else over the configured plan, as its removal asks.
    const previousRegistry = this.installedFrom.get(name)
    announce('removing')
    const removal = await settled('remove', name, this.removeBundle(name))
    if (removal.application === 'failed' || removal.application === 'cancelled') return { from, to: version, step: 'remove', result: removal }
    announce('installing')
    const result = await installTarget()
    if (result.application !== 'failed' && result.application !== 'cancelled') return { from, to: version, step: 'install', result }
    announce('restoring')
    // A target that installed but failed to start is still a dependency; it goes before the removed version returns.
    if (result.stage === 'enable') await settled('remove', name, this.removeBundle(name))
    // The reinstallation carries no request id, so cancelling the update cannot leave the package removed.
    const previous = target.kind === 'git' ? target.source : `${name}@${from}`
    const restore = await settled('install', previous, this.installBundle(previous, {
      saveExact, enabled, ...previousRegistry === undefined ? {} : { registry: previousRegistry },
    }))
    return { from, to: version, step: 'install', result, restore }
  }

  /**
   * The target of a Git copy's update: the caller's Git spec, pinned to a full commit of the copy's repository directory.
   * @param name The package name.
   * @param origin The repository directory the installed copy pins.
   * @param options The caller's spec and registry.
   * @returns The spec and the registry its dependencies are asked from first, or why the update is refused.
   */
  private planGitUpdate(name: string, origin: string, options: UpdateBundleOptions | undefined): UpdatePlan | ManagementError {
    const spec = options?.spec
    const pinned = spec === undefined ? undefined : pinnedGitOrigin(spec)
    if (spec === undefined || pinned === undefined) {
      return { code: 'invalid-spec', diagnostic: `${name} is installed from Git and updates only to a Git spec pinned to a full commit` }
    }
    if (pinned !== origin) {
      return { code: 'invalid-spec', diagnostic: `${spec} is not in the repository directory ${name} is installed from, ${origin}` }
    }
    return { spec, registry: this.registryFor(name, options?.registry), saveExact: false }
  }

  /**
   * Check that the network reaches the repository of a Git update's target. Only a network failure or a timeout
   * counts: a check Git cannot run, or one the repository refuses without credentials, leaves the answer to pnpm.
   * @param spec The target's pinned Git spec.
   * @returns The failed check, or undefined when the host answered or the check could not tell.
   */
  private async gitHostUnreachable(spec: string): Promise<PackageResult | undefined> {
    const parsed = parseInstallSpec(spec)
    /* v8 ignore next -- planGitUpdate accepts only a pinned Git spec */
    if (parsed.kind !== 'git') return undefined
    const env = this.profile.packageManager?.env === undefined ? {} : { env: this.profile.packageManager.env }
    const check = checkGitConnection(parsed, this.profile.dir, {
      timeoutMs: this.githubConnectionTimeoutMs, outputBytes: this.outputBytes, signal: this.abort.signal, ...env,
    })
    this.packageOperations.add(check)
    let failure: GithubConnectionFailure | undefined
    try { failure = await check } finally { this.packageOperations.delete(check) }
    this.abort.signal.throwIfAborted()
    if (failure?.kind !== 'network' && failure?.kind !== 'timeout') return undefined
    // The answer keeps a plain PackageResult; the check's command line stays out of the wire fields.
    const { argv: _argv, ...packageResult } = failure
    return packageResult
  }

  /**
   * Check a registry copy's update target on the registry plan before anything changes.
   * @param name The package name.
   * @param version The target version.
   * @param options The caller's registry, as for `listVersions`; a spec is refused.
   * @returns The exact spec and the registry that answered for it, or why the target cannot replace the bundle.
   */
  private async checkRegistryUpdate(
    name: string, version: string, options: UpdateBundleOptions | undefined,
  ): Promise<UpdatePlan | ManagementError> {
    const spec = `${name}@${version}`
    if (options?.spec !== undefined) return { code: 'invalid-spec', diagnostic: `${name} is installed from a registry and updates only to ${spec}` }
    const plan = registryPlan(this.registryFor(name, options?.registry), await this.registries())
    const checked = await this.askRegistries(spec, VERSION_FIELDS, plan, { kind: 'registry', spec, name })
    if (checked.status === 'refused') return { code: 'operation-error', diagnostic: checked.reason }
    const facts = versionFacts(checked.answer, name, version)
    if (!facts.bundle) return { code: 'not-bundle' }
    let compatibility
    try { compatibility = evaluatePluginCompatibility(facts.manifest, readProfileVersionExemptions(this.profile.dir)) }
    catch (error) { return { code: 'operation-error', diagnostic: messageOf(error) } }
    if (compatibility !== undefined && !compatibility.exempted) return { code: 'incompatible-version', incompatible: [incompatiblePlugin(compatibility)] }
    return { spec, registry: checked.registry, saveExact: true }
  }

  /**
   * The registry a version listing or an update asks first.
   * @param name The package name.
   * @param requested The caller's registry, when it named one.
   * @returns The requested registry, else the one this process last installed the package from, else undefined for the configured one.
   */
  private registryFor(name: string, requested: Registry | undefined): Registry | undefined {
    return requested !== undefined ? requested : this.installedFrom.get(name)
  }

  /**
   * Ask registries in turn through `pnpm view`, moving to the next one while a failure is the registry's: unreachable,
   * timed out, or without the package or version, which a mirror not yet synced reports.
   * @param spec The registry spec viewed.
   * @param fields The manifest fields printed.
   * @param plan The registries, in order; never empty.
   * @param parsed The spec's form, which decides whether a failure was the registry's.
   * @param signal Ends the lookup; a dropped lookup is not carried to the next registry.
   * @returns The parsed answer and the registry that gave it, or the last refusal, with every registry asked.
   */
  private async askRegistries(
    spec: string, fields: readonly string[], plan: readonly Registry[], parsed: ParsedInstallSpec, signal?: AbortSignal,
  ): Promise<RegistryAnswer> {
    const attempts: RegistryAttempt[] = []
    for (const [index, registry] of plan.entries()) {
      const view = await viewProfilePackage(this.profile.dir, spec, {
        ...this.profile.packageManager ?? { command: this.pnpmCommand },
        fields, timeoutMs: this.inspectTimeoutMs, ...signal === undefined ? {} : { signal }, registry,
      })
      const printed = view.stdout.replace(ANSI_SEQUENCE, '').trim()
      if (view.exitCode !== 0 || view.cause !== undefined || view.timedOut) {
        // pnpm prints a refusal as `{ error: { code, message } }` on stdout, with nothing on stderr.
        const log = [view.stderr.trim(), printedError(printed), view.cause === undefined ? '' : messageOf(view.cause)].filter(Boolean).join('\n')
        const kind = classifyInstallFailure({ log, timedOut: view.timedOut, ...view.cause === undefined ? {} : { cause: view.cause } })
        const reason = view.timedOut ? `pnpm view timed out after ${String(this.inspectTimeoutMs)}ms` : log || printed || `pnpm view exited with ${String(view.exitCode)}`
        const problem = kind === 'not-found' || kind === 'no-matching-version' ? 'not-found' : kind === 'network' || kind === 'timeout' ? 'network' : 'unknown'
        attempts.push({ registry, problem, reason })
        if (index < plan.length - 1 && signal?.aborted !== true && attributeFailure(kind, log, parsed) === 'registry') continue
        return { status: 'refused', problem, reason, attempts }
      }
      try {
        const answer: unknown = JSON.parse(printed || 'null')
        attempts.push({ registry })
        return { status: 'answered', answer, registry, attempts }
      } catch (error) {
        const reason = `unreadable pnpm view output: ${messageOf(error)}`
        attempts.push({ registry, problem: 'unknown', reason })
        return { status: 'refused', problem: 'unknown', reason, attempts }
      }
    }
    /* v8 ignore next -- the plan is never empty: every attempt returns or continues to the next */
    throw new Error('no registry was asked')
  }

  /** Persist a plugin entry's desired enablement and apply it on live profiles.
   * @param id Loader entry identity returned by listPlugins.
   * @param enabled Whether the plugin should run.
   * @returns Saved and runtime outcomes, including higher-priority overrides.
   */
  @Remote
  setPluginEnabled(id: PluginEntryId, enabled: boolean): Promise<ChangeResult> {
    return this.change(result => this.configure(async () => {
      const row = (await this.listPlugins()).find(item => item.entryId === id)
      if (row === undefined) throw new ManagementFailure('unknown-plugin')
      if (row.readOnlyReason !== undefined) throw new ManagementFailure(row.readOnlyReason)
      await writePluginEnabled(this.profile, row.patchId, row.moduleName, enabled)
      Object.assign(result, await this.reload(enabled ? [row.patchId] : []))
      const current = (await this.listPlugins()).find(item => item.entryId === id)
      return current?.enabled !== enabled && this.ownerContext.get('hmr') !== undefined ? 'overridden' : undefined
    }), { stage: 'enable', target: id, enabled }, 'plugin')
  }

  /** Select or remove a bundle layer while retaining installed dependencies.
   * @param name Bundle package name.
   * @param enabled Whether the bundle contributes its patch layer.
   * @returns Persisted and runtime outcomes.
   */
  @Remote
  setBundleEnabled(name: string, enabled: boolean): Promise<ChangeResult> {
    return this.change(result => this.configure(async () => {
      await this.selectBundle(name, enabled)
      Object.assign(result, enabled ? await this.publishAndReload(this.bundleRows(name).map(row => row.id)) : await this.reload())
    }), { stage: 'enable', target: name, enabled }, 'bundle')
  }

  /** Persist declared feature choices in opted-in JSON and legacy patches, optionally selecting the bundle.
   * Updated bundles require restart before changing features.
   * @param name Bundle package name.
   * @param enabledFeatureIds Complete set of selected feature IDs.
   * @param activate Whether to select the bundle in the same update.
   * @returns Persisted and runtime outcomes.
   */
  @Remote
  setBundleFeatures(name: string, enabledFeatureIds: string[], activate: boolean): Promise<ChangeResult> {
    return this.change(result => this.configure(async () => {
      const info = bundleManifest(name, this.profile.dir, this.profile.installAnchor, 'activation')
      if (info === undefined) throw new ManagementFailure('not-bundle')
      if (this.restartBundles.has(name)) throw new Error('Restart before changing updated bundle features')
      const rows = this.bundleRows(name)
      const features = declaredFeatures(info, rows)
      const known = new Set(features.map(feature => feature.id))
      if (new Set(enabledFeatureIds).size !== enabledFeatureIds.length || enabledFeatureIds.some(id => !known.has(id))) {
        throw new Error('Unknown or duplicate bundle feature selection')
      }
      const before = new Map<string, string | undefined>()
      const dir = resolveBundleDir('dsh', name, this.profile.installAnchor, this.profile.dir)
      const bundle = info.dsh?.bundle
      const featurePath = bundle?.featureConfig === undefined ? undefined : bundleFeatureConfigPath(this.profile.dir, name)
      if (bundle?.featureConfig !== undefined) readBundleFeatureConfig(this.profile.dir, dir, name, bundle)
      for (const filename of ['package.json', 'cordis.patch.yml']) {
        const path = join(this.profile.dir, filename)
        try { before.set(path, await readFile(path, 'utf8')) }
        catch (error) {
          if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
          before.set(path, undefined)
        }
      }
      if (featurePath !== undefined) before.set(featurePath, await readFile(featurePath, 'utf8'))
      try {
        if (featurePath !== undefined) {
          await writeFileAtomic(featurePath, JSON.stringify({ version: 1,
            features: Object.fromEntries(features.map(feature => [feature.id, enabledFeatureIds.includes(feature.id)])) }, null, 2) + '\n', { mode: 0o600 })
        }
        await writePluginEnabledBatch(this.profile, features.map((feature) => {
          const row = rows.find(candidate => candidate.id === feature.rowId)
          if (row === undefined) throw new Error(`Missing bundle feature row: ${feature.rowId}`)
          return { id: feature.rowId, name: row.name, enabled: enabledFeatureIds.includes(feature.id) }
        }))
        if (activate) await this.selectBundle(name, true)
        Object.assign(result, await this.reload(activate ? rows.map(row => row.id) : []))
        if (featurePath !== undefined) result.changed = before.get(featurePath) !== await readFile(featurePath, 'utf8')
      } catch (error) {
        await this.restoreFiles(before)
        await this.reload()
        throw error
      }
    }), { stage: 'enable', target: name, enabled: activate }, 'bundle')
  }

  /** Register a live Host operation shared by a bundle's Client UI and Agent tool.
   * @param packageName Owning bundle package name.
   * @param id Operation ID within the bundle.
   * @param run Handler for validated text input and cancellation.
   * @returns Disposer that removes this registration.
   */
  registerAction(
    packageName: string, id: string, run: (input: Record<string, string>, signal: AbortSignal) => Promise<string>,
  ): () => void {
    if (packageName.trim() === '' || !/^[a-z][a-z0-9-]*$/.test(id)) throw new Error('Invalid bundle action identity')
    const key = `${packageName}#${id}`
    if (this.actions.has(key)) throw new Error(`Bundle action already registered: ${key}`)
    this.actions.set(key, run)
    return () => { if (this.actions.get(key) === run) this.actions.delete(key) }
  }

  /** Invoke a registered operation through the generated plugin-manager Remote.
   * @param packageName Owning bundle package name.
   * @param id Operation ID within the bundle.
   * @param input Text fields supplied by the caller.
   * @param signal Cancellation signal.
   * @returns Bounded text output.
   */
  @Remote
  async invokeAction(packageName: string, id: string, input: Record<string, string>, signal: AbortSignal): Promise<{ output: string }> {
    const run = this.actions.get(`${packageName}#${id}`)
    if (run === undefined) throw new Error(`Bundle action is unavailable: ${packageName}#${id}`)
    const output = await run(input, signal)
    if (Buffer.byteLength(output, 'utf8') > this.outputBytes) throw new Error('Bundle action output is too large')
    return { output }
  }

  /**
   * Install a package using the same pnpm implementation as dsh plugin. GitHub
   * repositories get a connection check bounded by githubConnectionTimeoutMs before pnpm starts;
   * only network failures or timeouts stop installation, and a stop streams the check's diagnostic
   * as the installation's install-log run under its request id, while pnpm owns authentication and transport fallback. An
   * HTTP(S) Git URL on another host is installed over SSH instead when access probes bounded by gitTransportTimeoutMs
   * find that only SSH can read it. A run
   * that fails, is cancelled, or adds a package without a bundle patch restores
   * `package.json` and `pnpm-lock.yaml` as they were; downloaded files can stay.
   * @param spec One package spec, including local paths relative to the invocation directory.
   * @param options Whether to activate the installed bundle (defaults to true), the request id a cancellation names,
   * the pending build scripts to allow, whether to save an exact dependency, and the registry asked first.
   * @returns Package-manager diagnostics, the registries asked, and the observed activation outcome.
   */
  @Remote
  installBundle(spec: string, options?: InstallBundleOptions): Promise<ChangeResult> {
    return this.install(spec, options)
  }

  private install(
    spec: string, options?: InstallBundleOptions, update?: { name: string; version: string; before: ProfileManifest },
  ): Promise<ChangeResult> {
    const requestId = options?.requestId
    const control: InstallControl = { abort: new AbortController(), phase: 'installing', result: Promise.resolve(null) }
    const stopped = (): boolean => control.abort.signal.aborted || this.abort.signal.aborted
    if (requestId !== undefined) this.installs.set(requestId, control)
    const announce = (phase: PluginInstallProgress['phase'], attempt?: PluginInstallProgress['attempt']): void => {
      if (requestId !== undefined) this.ownerContext.emit('plugin-manager/install-state', { requestId, phase, ...attempt === undefined ? {} : { attempt } })
    }
    const result = this.change(async (result) => {
      if (spec.trim() === '' || spec.startsWith('-')) throw new ManagementFailure('invalid-spec')
      if (stopped()) throw new InstallCancelledError()
      const before = readProfileManifest('dsh', this.profile.dir).dependencies ?? {}
      const known = specPackageName(spec, before, this.profile.dir)
      if (update === undefined && this.ownerContext.get('hmr') !== undefined && known !== undefined && Object.hasOwn(before, known)) {
        throw new ManagementFailure('already-installed')
      }
      if (update !== undefined
        && bundleManifest(update.name, this.profile.dir, this.profile.installAnchor)?.version !== update.before.version) {
        throw new Error('Bundle version changed; check updates again')
      }
      if (options?.approvedBuilds !== undefined) {
        await approveBuilds(this.profile.dir, options.approvedBuilds)
        result.approvedBuilds = options.approvedBuilds
      }
      const files = await this.readRestoredFiles()
      let entryBackup: UpdateEntryBackup | undefined
      if (update !== undefined) {
        const pending = `${bundleFeatureConfigPath(this.profile.dir, update.name)}.update.json`
        if (existsSync(pending) && lstatSync(pending).isSymbolicLink()) throw new Error('Refusing linked feature update configuration')
        files.set(pending, existsSync(pending) ? await readFile(pending, 'utf8') : undefined)
      }
      let name: string
      let version: string | undefined
      try {
        if (update !== undefined) entryBackup = await backupUpdateEntry(this.profile.dir, update.name)
        result.registries = []
        const parsed = parsedForRegistry(spec)
        const signal = AbortSignal.any([this.abort.signal, control.abort.signal])
        const env = this.profile.packageManager?.env === undefined ? {} : { env: this.profile.packageManager.env }
        const connection = checkGithubConnection(parsed, this.profile.dir, {
          timeoutMs: this.githubConnectionTimeoutMs, outputBytes: this.outputBytes, signal, ...env,
        })
        this.packageOperations.add(connection)
        let connectionFailure: GithubConnectionFailure | undefined
        try { connectionFailure = await connection }
        finally { this.packageOperations.delete(connection) }
        if (stopped()) throw new InstallCancelledError()
        if (connectionFailure?.kind === 'network' || connectionFailure?.kind === 'timeout') {
          // The answer keeps a plain PackageResult; the check's command line is only streamed as the run below.
          const { argv, ...packageResult } = connectionFailure
          result.packageResult = packageResult
          result.failedAt = 'spec-host'
          // pnpm never runs, so the check is the installation's only run: stream its failure into the install log.
          // A timed-out Git reports no exit code of its own, unlike the result, which records the status it is read as.
          if (requestId !== undefined) {
            this.ownerContext.emit('plugin-manager/install-log', {
              requestId, jobId: randomUUID(), argv, cwd: this.profile.dir, stream: 'stderr',
              text: connectionFailure.output, exitCode: connectionFailure.timedOut === true ? null : connectionFailure.exitCode,
            })
          }
          throw new Error(connectionFailure.output)
        }
        const transport = chooseGitTransport(parsed, this.profile.dir, { timeoutMs: this.gitTransportTimeoutMs, signal, ...env })
        this.packageOperations.add(transport)
        let installSpec: string
        try { installSpec = await transport }
        finally { this.packageOperations.delete(transport) }
        if (stopped()) throw new InstallCancelledError()
        // The last run is the result's; the registries asked stay listed whatever the outcome.
        const plan = registryPlan(options?.registry, await this.registries())
        let run: PackageResult | undefined
        let used: Registry = null
        for (const [index, registry] of plan.entries()) {
          if (index > 0) await this.restoreFiles(files)
          // A stop that landed while the files went back, or before the first run, starts no run with a dead signal.
          if (stopped()) throw new InstallCancelledError()
          result.registries.push(registry)
          used = registry
          announce('installing', { registry, index: index + 1, total: plan.length })
          // Updating a declared dependency must name the package before pnpm resolves its previous registry range.
          const packageSpec = update === undefined ? installSpec : `${update.name}@file:${installSpec.replaceAll('\\', '/')}`
          run = await this.runPnpm(
            ['add', packageSpec, ...options?.saveExact === true ? ['--save-exact'] : [], ...registryArguments(registry)],
            control.abort.signal, requestId, options?.expected,
          )
          result.packageResult = run
          if (stopped()) throw new InstallCancelledError()
          // A compatibility refusal is the package's own answer, so no other registry is asked.
          if (run.incompatible !== undefined) throw new ManagementFailure('incompatible-version', run.incompatible)
          // So is a run that installed another package, version, or no bundle where the caller expects one.
          if (run.unmet !== undefined) throw new ManagementFailure(run.unmet)
          // A run this manager terminated is not a success, even when pnpm trapped the signal and exited 0.
          if (run.exitCode === 0 && run.timedOut !== true) break
          /* v8 ignore next 2 -- runPnpm classifies every run it does not report as succeeded */
          if (run.kind === undefined) break
          // What the last failed run could not reach; a later run that succeeds leaves nothing to say.
          delete result.failedAt
          // A run this manager terminated got no answer from the registry at all, so no registry explains it.
          if (run.timedOut === true) break
          const failedAt = attributeFailure(run.kind, run.output, parsedForRegistry(installSpec))
          if (failedAt !== 'other') result.failedAt = failedAt
          if (failedAt !== 'registry' || index === plan.length - 1) break
        }
        /* v8 ignore next -- the plan is never empty, so a run always settled */
        if (run === undefined) throw new Error('no registry was asked')
        // A terminated run reports no usable exit status, so neither its files nor its bundle are trusted.
        const succeeded = run.exitCode === 0 && run.timedOut !== true
        if (succeeded) delete result.failedAt
        if (!succeeded) {
          // pnpm-workspace.yaml is not restored, so the names it left undecided, or reported as blocked, are offered for approval.
          try { result.pendingBuilds = await recordPendingBuilds(this.profile.dir, run.output) }
          catch (error) {
            this.ownerContext.logger.warn('Could not read pending build approvals after pnpm failed', error)
          }
          throw new Error(run.output)
        }
        const after = readProfileManifest('dsh', this.profile.dir).dependencies ?? {}
        const installed = Object.keys(after).filter(name => before[name] !== after[name])
        // Without HMR a repeated installation can leave the saved dependency as it was.
        if (installed.length === 0) {
          const local = specPackageName(spec, after, this.profile.dir)
          if (local !== undefined && Object.hasOwn(after, local)) installed.push(local)
        }
        const target = installed[0]
        if (installed.length !== 1 || target === undefined) throw new ManagementFailure('ambiguous-install')
        name = target
        const dir = resolveBundleDir('dsh', name, this.profile.installAnchor, this.profile.dir)
        const manifest = bundleManifest(name, this.profile.dir, this.profile.installAnchor)
        if (update !== undefined && (name !== update.name || manifest?.name !== update.name || manifest.version !== update.version)) {
          throw new Error('Installed update identity differs from the verified archive')
        }
        if (manifest?.dsh?.bundle === undefined) throw new ManagementFailure('not-bundle')
        const compatibility = evaluatePluginCompatibility(manifest, readProfileVersionExemptions(this.profile.dir))
        if (compatibility !== undefined && !compatibility.exempted) throw new ManagementFailure('incompatible-version', [incompatiblePlugin(compatibility)])
        for (const file of bundlePatchPaths(dir, manifest.dsh.bundle)) loadOverlayPatches('dsh', file)
        if (update?.before.dsh?.bundle?.featureConfig !== undefined) {
          await stageBundleFeatureConfigUpdate(this.profile.dir, name, dir, update.version, update.before.dsh.bundle, manifest.dsh.bundle)
        }
        if (stopped()) throw new InstallCancelledError()
        version = manifest.version
        this.installedFrom.set(name, used)
      } catch (error) {
        // pnpm has exited by now, so the files it rewrote go back as they were.
        await this.restoreFiles(files)
        await entryBackup?.restore()
        throw error
      } finally {
        await entryBackup?.discard()
      }
      control.phase = 'applying'
      announce('applying')
      result.bundle = name
      if (version !== undefined) result.version = version
      result.target = name
      result.stage = 'enable'
      return this.configure(async () => {
        if (update !== undefined) return 'restart-required'
        if (options?.enabled !== false) await this.selectBundle(name, true)
        // Without HMR the replaced package's plugins keep running until the restart the result already reports.
        if (Object.hasOwn(before, name) && this.ownerContext.get('hmr') === undefined) return
        // A selected bundle's own rows must start.
        const selected = bundleSelection(readProfileManifest('dsh', this.profile.dir)).includes(name)
        Object.assign(result, await this.publishAndReload(selected ? this.bundleRows(name).map(row => row.id) : []))
      })
    }, { stage: 'install', target: spec, enabled: options?.enabled !== false }, 'install')
    control.result = result
    return result.finally(() => { if (requestId !== undefined) this.installs.delete(requestId) })
  }

  /** Recover the result of an active installation without cancelling it.
   * @param requestId The id supplied when installation started.
   * @returns The installation's outcome after it settles, or null if no active request has that id.
   * Completed results are not retained; null establishes neither success nor cancellation.
   */
  @Remote
  async waitForInstall(requestId: PluginInstallRequestId): Promise<ChangeResult | null> {
    return this.installs.get(requestId)?.result ?? null
  }

  /** Stop an installation this manager owns and wait until its files are back.
   * @param requestId The id the installation was started with.
   * @returns `cancelled` once the Git check or pnpm exited and the files are restored, `too-late` once the bundle is being
   * applied, `not-running` for any other id.
   */
  @Remote
  async cancelInstall(requestId: PluginInstallRequestId): Promise<PluginInstallCancellation> {
    const control = this.installs.get(requestId)
    if (control === undefined) return { status: 'not-running' }
    if (control.phase === 'applying') return { status: 'too-late' }
    this.ownerContext.emit('plugin-manager/install-state', { requestId, phase: 'cancelling' })
    control.abort.abort()
    /* v8 ignore next -- change() folds every failure into its result; only a lock or disposal error rejects */
    await control.result.then(() => undefined, () => undefined)
    return { status: 'cancelled' }
  }

  /** Unload and remove a profile-owned bundle dependency through dsh plugin's pnpm path; a selected name no
   * dependency holds is only deselected.
   * @param name Installed dependency or selected bundle name.
   * @returns Removal diagnostics and the remaining profile state.
   */
  @Remote
  removeBundle(name: string): Promise<ChangeResult> {
    return this.change(async (result) => {
      const installed = await this.configure(async () => {
        const bundle = (await this.listing(new Set([name]))).find(item => item.name === name)
        if (bundle === undefined || !bundle.removable) throw new ManagementFailure('not-removable')
        if (this.ownerContext.get('hmr') === undefined && (this.profile.startedBundles.includes(name)
          || (bundle.error === undefined && this.bundleRows(name).some(row => [...this.ctx.loader.entries()]
            .some(entry => entry.options.id === row.id && entry.fiber !== undefined))))) {
          throw new ManagementFailure('stop-profile')
        }
        const contributions = bundle.error === undefined ? this.bundleRows(name) : []
        if (bundle.enabled) {
          await this.selectBundle(name, false)
          Object.assign(result, await this.reload())
        }
        if ([...this.ctx.loader.entries()].some(entry => entry.fiber?.uid != null
          && contributions.some(row => row.id === entry.options.id && row.name === entry.options.name))) {
          throw new ManagementFailure('bundle-in-use')
        }
        return bundle.installed
      })
      if (!installed) return
      // `pnpm remove` takes no `--registry` option; the generic configuration flag sets the same setting. A package
      // installed before this process started is removed with the registry an installation asks first.
      const registry = this.installedFrom.has(name) ? this.installedFrom.get(name) : this.configuredRegistries.registry
      result.packageResult = await this.runPnpm(['remove', name, ...typeof registry === 'string' ? [`--config.registry=${registry}`] : []])
      if (result.packageResult.exitCode !== 0 || result.packageResult.timedOut === true) {
        throw new Error(result.packageResult.output)
      }
      this.installedFrom.delete(name)
      Object.assign(result, await this.configure(() => this.publishAndReload()))
    }, { stage: 'remove', target: name }, 'remove')
  }

  /** The rows a bundle's patch inserts and the existing rows it changes; an unreadable patch throws. */
  private async declaredRows(
    name: string,
    info: ProfileManifest,
    icons: Map<string, PluginIcon>,
    iconURL: (image: PluginIcon) => string,
    displayMetadata: boolean,
    live: ReadonlyMap<string, { entryId: PluginEntryId; baseUrl: string | undefined }>,
  ): Promise<Pick<BundleInfo, 'rows' | 'overrides'>> {
    const bundle = info.dsh?.bundle
    /* v8 ignore next -- bundleManifest answers only manifests that declare a patch */
    if (bundle === undefined) return { rows: [], overrides: [] }
    const dir = resolveBundleDir('dsh', name, this.profile.installAnchor, this.profile.dir)
    const patchFiles = bundlePatchPaths(dir, bundle)
    const patches: PatchOptions[] = patchFiles.flatMap(file => loadOverlayPatches('dsh', file))
    const hasPackages = this.ctx.get('pluginPackages') !== undefined
    const manifestHref = pathToFileURL(join(dir, 'package.json')).href
    const rowSpecs = flatten(composeEntries([patches.filter(item => item.insert !== undefined)]))
      .filter((row): row is typeof row & { id: string; name: string } =>
        typeof row.id === 'string' && typeof row.name === 'string' && row.group !== true)
    const rows: BundleRowInfo[] = await Promise.all(rowSpecs.map(async (row) => {
      const active = live.get(row.id)
      const entryId = active?.entryId
      const base = active?.baseUrl ?? manifestHref
      const meta = !displayMetadata || !hasPackages ? undefined : await this.bundleMetaOfAsync(row.name, base, icons, iconURL)
      this.abort.signal.throwIfAborted()
      return { rowId: row.id, moduleName: row.name,
        ...entryId === undefined ? {} : { entryId }, ...meta === undefined ? {} : { meta } }
    }))
    const declared = new Set(rows.map(row => row.rowId))
    const overrides = [...new Set(patches.flatMap(item =>
      item.insert === undefined && typeof item.id === 'string' && !declared.has(item.id) ? [item.id] : []))]
    return { rows, overrides }
  }

  /** Run one pnpm command in the profile, streaming its output as install-log chunks; `expected` is the package an `add` must install. */
  private async runPnpm(
    args: readonly string[], signal?: AbortSignal, requestId?: PluginInstallRequestId, expected?: InstallBundleOptions['expected'],
  ): Promise<PackageResult> {
    const jobId = randomUUID()
    const argv = ['pnpm', ...args]
    const cwd = this.profile.dir
    const identity = requestId === undefined ? {} : { requestId }
    const task = runProfilePnpm({ ...this.profile, profile: this.profile.name }, args, {
      execution: 'service', ...this.profile.packageManager ?? { command: this.pnpmCommand },
      signal: signal === undefined ? this.abort.signal : AbortSignal.any([this.abort.signal, signal]),
      outputBytes: this.outputBytes, activateNewBundles: false, idleTimeoutMs: this.idleTimeoutMs,
      lookupTimeoutMs: this.inspectTimeoutMs, ...expected === undefined ? {} : { expected },
      onOutput: (text, stream) => {
        this.ownerContext.emit('plugin-manager/install-log', { ...identity, jobId, argv, cwd, stream, text })
      },
    })
    this.packageOperations.add(task)
    try {
      const result = await task
      this.ownerContext.emit('plugin-manager/install-log', {
        ...identity, jobId, argv, cwd, stream: 'stdout', text: '', exitCode: signal?.aborted === true ? null : result.exitCode,
      })
      // A terminated run keeps its own kind even when pnpm trapped the signal and exited 0.
      if (result.exitCode === 0 && result.timedOut !== true) return result
      return {
        ...result,
        kind: classifyInstallFailure({ log: result.output, ...result.timedOut === true ? { timedOut: true } : {} }),
      }
    } catch (error) {
      this.ownerContext.emit('plugin-manager/install-log', { ...identity, jobId, argv, cwd, stream: 'stderr', text: messageOf(error), exitCode: null })
      throw error
    } finally {
      this.packageOperations.delete(task)
    }
  }

  /** The profile files an installation may rewrite, as they are now; absent files read as undefined. */
  private async readRestoredFiles(): Promise<Map<string, string | undefined>> {
    const files = new Map<string, string | undefined>()
    for (const name of RESTORED_FILES) {
      const path = join(this.profile.dir, name)
      files.set(path, existsSync(path) ? await readFile(path, 'utf8') : undefined)
    }
    return files
  }

  /** Put the profile files back; pnpm has exited by the time this runs. */
  private async restoreFiles(files: Map<string, string | undefined>): Promise<void> {
    for (const [path, content] of files) {
      if (content === undefined) await rm(path, { force: true })
      else await writeFileAtomic(path, content, { mode: 0o600 })
    }
  }

  private async selectBundle(name: string, enabled: boolean): Promise<void> {
    const manifest = readProfileManifest('dsh', this.profile.dir)
    const previous = bundleSelection(manifest)
    if (enabled || !previous.includes(name)) {
      const metadata = bundleManifest(name, this.profile.dir, this.profile.installAnchor, 'activation')
      if (metadata === undefined) throw new ManagementFailure('not-bundle')
      if (enabled) {
        assertBundlePlatform(metadata.dsh?.bundle?.platforms, process.platform)
        const compatibility = evaluatePluginCompatibility(metadata, readProfileVersionExemptions(this.profile.dir))
        if (compatibility !== undefined && !compatibility.exempted) throw new ManagementFailure('incompatible-version', [incompatiblePlugin(compatibility)])
        this.bundleRows(name)
      }
    }
    if (!enabled && previous.includes(name)) {
      if (this.protectsManager(name)) throw new ManagementFailure('management-required')
    }
    const bundles = enabled ? [...previous, ...previous.includes(name) ? [] : [name]] : previous.filter(item => item !== name)
    if (JSON.stringify(previous) === JSON.stringify(bundles)) return
    manifest.dsh = { ...manifest.dsh, profile: { ...manifest.dsh?.profile, bundles } }
    await saveManifest(this.profile.dir, manifest)
    if (enabled) this.protectsManager(name)
  }

  private bundleRows(name: string): EntryOptions[] {
    const info = bundleManifest(name, this.profile.dir, this.profile.installAnchor, 'activation')
    if (info?.dsh?.bundle === undefined) return []
    const dir = resolveBundleDir('dsh', name, this.profile.installAnchor, this.profile.dir)
    return flatten(composeEntries([bundlePatchPaths(dir, info.dsh.bundle).flatMap(file => loadOverlayPatches('dsh', file))]))
  }

  private protectsManager(name: string): boolean {
    if (this.managementBundles.has(name)) return true
    let rows: EntryOptions[]
    try { rows = this.bundleRows(name) } catch (_error) {
      // Unreadable bundles contribute no new rows; listBundles reports their diagnostics.
      return false
    }
    const protectedBundle = rows.some(row => PROTECTED_PLUGINS.has(row.name) || `include:${row.id}` === this.ownerEntryId)
    if (protectedBundle) this.managementBundles.add(name)
    return protectedBundle
  }

  private configure<T>(operation: () => Promise<T>): Promise<T> {
    const hmr = this.ownerContext.get('hmr')
    const apply = () => { this.abort.signal.throwIfAborted(); return operation() }
    return hmr === undefined ? apply() : hmr.runExclusive(apply)
  }

  /**
   * Publish the profile's runtime resolution without HMR, unless a deselected startup bundle still runs and needs the
   * current table. A publication that needs a restart waits for the restart the result already reports.
   */
  private async refreshPackages(): Promise<void> {
    const selected = bundleSelection(readProfileManifest('dsh', this.profile.dir))
    if (this.profile.startedBundles.some(name => !selected.includes(name))) return
    try {
      const packages = this.ownerContext.get('pluginPackages')
      // A dropped mapping's bundle is not running: the guard above keeps the table while a deselected startup bundle runs.
      if (packages?.resolution !== undefined) await packages.refresh()
    } catch (error) {
      if (!(error instanceof ResolutionRestartRequired)) throw error
    }
  }

  /**
   * Apply a package change: without HMR, publish the runtime resolution when that is safe, then {@link reload}.
   * @param requiredIds Entry ids that must start.
   * @returns The reload's outcome.
   */
  private async publishAndReload(requiredIds: readonly string[] = []): Promise<Reload> {
    if (this.ownerContext.get('hmr') === undefined) await this.refreshPackages()
    return this.reload(requiredIds)
  }

  /**
   * Apply the saved profile; with HMR it recomposes live, including the runtime resolution.
   * @param requiredIds Entry ids that must start.
   * @returns Warnings about entries that were already inactive, and why the change waits for a restart, if it does.
   */
  private async reload(requiredIds: readonly string[] = []): Promise<Reload> {
    if (this.restartBundles.size > 0) return { warnings: [], restartReason: 'package-moved' }
    const hmr = this.ownerContext.get('hmr')
    if (hmr === undefined) {
      // Startup-only profiles recompose at restart; the saved patches still have to compose.
      composeEntries([readProfilePatches('dsh', this.profile)])
      return { warnings: [] }
    }
    const { warnings, pending, restartReason } = await hmr.reconcileProfile(requiredIds)
    const restart = restartReason ?? pending[0]?.reason
    return restart === undefined ? { warnings } : { warnings, restartReason: restart }
  }

  private async change(
    operation: (result: ChangeResult) => Promise<ChangeResult['application'] | void>,
    request: Pick<ChangeResult, 'stage' | 'target' | 'enabled'>,
    reason: PluginChange['reason'],
    identity?: Pick<PluginOperation, 'target' | 'version'>,
  ): Promise<ChangeResult> {
    const id = randomUUID() as PluginOperationId
    const target = identity === undefined ? this.operationTarget(reason, request.target) : identity.target
    const version = identity === undefined ? this.operationVersion(reason, reason === 'plugin' ? request.target : target) : identity.version
    const facts = { id, reason, stage: request.stage,
      target,
      ...version === undefined ? {} : { version },
      ...request.enabled === undefined ? {} : { enabled: request.enabled } }
    this.reportOperation({ ...facts, time: new Date().toISOString(), phase: 'started' })
    let settled: ChangeResult
    try {
      settled = await withFileLock(join(this.profile.dir, 'package.json'), async () => {
        if (this.abort.signal.aborted) {
          throw new PluginManagerError('plugin-manager: the manager is disposed; retry after the Host reloads it', 'PLUGIN_MANAGER_UNAVAILABLE')
        }
        const before = this.diskState()
        const result: ChangeResult = { ...request, changed: false,
          ...this.ownerContext.get('hmr') === undefined ? { application: 'restart-required', restartReason: 'no-hmr' }
            : this.restartBundles.size > 0 ? { application: 'restart-required', restartReason: 'package-moved' } : { application: 'applied' } }
        try {
          const outcome = await operation(result)
          if (outcome !== undefined) result.application = outcome
          // A reload that waits for a restart leaves the change saved but not applied.
          else if (result.application === 'applied' && result.restartReason !== undefined) result.application = 'restart-required'
        } catch (error) {
          if (error instanceof InstallCancelledError) {
            result.application = 'cancelled'
          } else {
            result.application = 'failed'
            result.error = managementError(error)
          }
        }
        if (result.application !== 'restart-required') delete result.restartReason
        result.changed ||= before !== this.diskState()
        this.metas.clear()
        this.ownerContext.emit('plugin-manager/changed', { reason })
        return result
      }, { waitMs: this.lockWaitMs })
    } catch (error) {
      this.reportOperation({ ...facts, time: new Date().toISOString(), phase: 'unknown' })
      throw error
    }
    const refusedVersion = reason === 'install'
      ? settled.error?.incompatible?.find(plugin => plugin.name === facts.target)?.version
      : undefined
    const observedVersion = diagnosticVersion(settled.version ?? refusedVersion)
    this.reportOperation({ ...facts, time: new Date().toISOString(), phase: 'settled',
      stage: settled.stage, target: settled.bundle === undefined ? facts.target : installOperationTarget(settled.bundle),
      application: settled.application, changed: settled.changed,
      ...observedVersion === undefined ? {} : { version: observedVersion },
      ...settled.error === undefined ? {} : { errorCode: settled.error.code },
      ...settled.restartReason === undefined ? {} : { restartReason: settled.restartReason } })
    return settled
  }

  private reportOperation(operation: PluginOperation): void {
    void this.ownerContext.parallel('plugin-manager/operation', operation).catch((_error: unknown) => {
      // All subscribers run; diagnostic failures cannot change the management result.
      console.error('dsh plugin-manager: operation diagnostic delivery failed')
    })
  }

  private operationTarget(reason: PluginChange['reason'], target: string): string | null {
    if (reason !== 'plugin') {
      const name = installOperationTarget(target)
      return reason === 'install' || name === target ? name : null
    }
    return target.length <= 256 && [...this.ctx.loader.entries()].some(entry => entry.id === target) ? target : null
  }

  /** Read the request-time package version without preventing recovery from damaged metadata. */
  private operationVersion(reason: PluginChange['reason'], target: string | null): string | undefined {
    if (reason === 'install' || target === null) return undefined
    try {
      if (reason !== 'plugin') return diagnosticVersion(bundleManifest(target, this.profile.dir, this.profile.installAnchor)?.version)
      const entry = [...this.ctx.loader.entries()].find(row => row.id === target)
      const source = entry?.parent.tree.ctx.baseUrl
      if (entry === undefined || source === undefined) return undefined
      return diagnosticVersion(this.ownerContext.get('pluginPackages')?.packageOf(entry.options.name, source)?.version)
    } catch (_error) {
      // Disabling or removing a broken package must not depend on diagnostic metadata being readable.
      return undefined
    }
  }

  private diskState(): string {
    return ['package.json', 'cordis.patch.yml', 'pnpm-workspace.yaml', PROFILE_COMPATIBILITY_FILENAME].map((file) => {
      try { return readFileSync(join(this.profile.dir, file), 'utf8') }
      catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return ''
        throw error
      }
    }).join('\0')
  }
}

export default PluginManager
