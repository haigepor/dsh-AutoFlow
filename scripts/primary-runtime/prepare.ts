/** Prepare pinned, relocatable script interpreters without installing into the build host. */

import { execFileSync } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import {
  closeSync, cpSync, existsSync, fsyncSync, lstatSync, mkdirSync, mkdtempSync,
  openSync, readdirSync, readFileSync, readlinkSync, renameSync, rmSync, statSync, writeFileSync, writeSync,
} from 'node:fs'
import { cp } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import extractZip from 'extract-zip'
import { unzipSync } from 'fflate'
import { x as extractTar } from 'tar'
import { copyPrimaryRuntime, parsePrimaryRuntime, workspaceDependencyPaths, type PrimaryRuntimeManifest } from '@deepseek-ai/dsh-tool-workspace-dependencies'
import { acceptsNpmPlatform } from '../npm-platform.ts'
import lock from './lock.json' with { type: 'json' }
import { prunePrimaryRuntimePythonTests } from './prune-python-tests.ts'

/**
 * Download or reuse an archive only when its bytes match the release lock.
 * @param url - Locked archive URL.
 * @param sha256 - Expected hexadecimal digest for the selected algorithm.
 * @param cache - Download cache directory.
 * @param algorithm - Digest algorithm; npm archives use SHA-512.
 * @returns Verified local archive path.
 */
export async function downloadPrimaryRuntimeAsset(url: string, sha256: string, cache: string, algorithm: 'sha256' | 'sha512' = 'sha256'): Promise<string> {
  mkdirSync(cache, { recursive: true })
  const destination = join(cache, sha256)
  let bytes: Buffer
  let cached = true
  try { bytes = readFileSync(destination) } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
    cached = false
    const timeout = Number(process.env.DSH_RESOURCE_DOWNLOAD_TIMEOUT_MS ?? '300000')
    if (!Number.isSafeInteger(timeout) || timeout < 1 || timeout > 2_147_483_647) throw new Error('DSH_RESOURCE_DOWNLOAD_TIMEOUT_MS must be an integer from 1 to 2147483647')
    const response = await fetch(url, { signal: AbortSignal.timeout(timeout) })
    if (!response.ok) throw new Error(`primary runtime download: ${String(response.status)} ${url}`)
    bytes = Buffer.from(await response.arrayBuffer())
  }
  if (createHash(algorithm).update(bytes).digest('hex') !== sha256) {
    rmSync(destination, { force: true })
    throw new Error(`primary runtime download: checksum mismatch for ${url}`)
  }
  if (cached) return destination
  const temporary = join(cache, `.${randomUUID()}`)
  try {
    writeFileSync(temporary, bytes)
    renameSync(temporary, destination)
  } finally {
    rmSync(temporary, { force: true })
  }
  return destination
}

/** Pinned npm tarball, without dependency resolution or lifecycle scripts. */
export interface RuntimeNpmArchive {
  /** Exact published package name. */
  readonly name: string
  /** Exact published version. */
  readonly version: string
  /** Registry tarball URL. */
  readonly url: string
  /** npm SHA-512 integrity. */
  readonly integrity: string
}

/**
 * Download and unpack one locked npm package without running its scripts.
 * @param artifact - Published tarball identity and integrity.
 * @param destination - Empty package directory.
 * @param cache - Verified archive cache.
 * @returns Resolves after package identity validation.
 */
export async function downloadRuntimeNpmPackage(artifact: RuntimeNpmArchive, destination: string, cache: string): Promise<void> {
  if (!/^sha512-[A-Za-z0-9+/]+={0,2}$/u.test(artifact.integrity)) throw new Error(`runtime download: invalid integrity for ${artifact.name}`)
  const checksum = Buffer.from(artifact.integrity.slice(7), 'base64').toString('hex')
  const archive = await downloadPrimaryRuntimeAsset(artifact.url, checksum, cache, 'sha512')
  mkdirSync(destination, { recursive: true })
  await extractTar({ file: archive, cwd: destination, strip: 1 })
  const installed = JSON.parse(readFileSync(join(destination, 'package.json'), 'utf8')) as { name?: string; version?: string }
  if (installed.name !== artifact.name || installed.version !== artifact.version) throw new Error(`runtime download: package identity mismatch for ${artifact.name}`)
}

/**
 * Prepare the locked standalone Node independently of Python and pnpm.
 * @param target - Target interpreter platform.
 * @param destination - Directory receiving bin/node and LICENSE.
 * @param cache - Verified archive cache.
 * @returns Resolves after extracting the interpreter.
 */
export async function downloadNodeRuntime(target: PrimaryRuntimeTarget, destination: string, cache: string): Promise<void> {
  const artifact = lock.targets[target]
  const filename = `node-v${lock.nodeVersion}-${artifact.nodeArchive}`
  const archive = await downloadPrimaryRuntimeAsset(`https://nodejs.org/dist/v${lock.nodeVersion}/${filename}`, artifact.nodeSha256, cache)
  const rootPrefix = filename.replace(/\.(?:zip|tar\.gz)$/u, '')
  if (target.startsWith('win-')) {
    const nodeEntry = `${rootPrefix}/node.exe`
    const licenseEntry = `${rootPrefix}/LICENSE`
    const extracted = unzipSync(readFileSync(archive), {
      filter: file => file.name === nodeEntry || file.name === licenseEntry,
    })
    const nodeBytes = extracted[nodeEntry]
    const licenseBytes = extracted[licenseEntry]
    if (nodeBytes === undefined || licenseBytes === undefined) {
      throw new Error(`primary runtime: ${filename} is missing node.exe or LICENSE`)
    }
    mkdirSync(join(destination, 'bin'), { recursive: true })
    writeFileSync(join(destination, 'bin', 'node.exe'), nodeBytes)
    writeFileSync(join(destination, 'LICENSE'), licenseBytes)
    return
  }
  const staging = mkdtempSync(join(tmpdir(), 'dsh-node-'))
  try {
    await extractTar({ file: archive, cwd: staging })
    const source = join(staging, rootPrefix)
    mkdirSync(join(destination, 'bin'), { recursive: true })
    cpSync(join(source, 'bin', 'node'), join(destination, 'bin', 'node'))
    cpSync(join(source, 'LICENSE'), join(destination, 'LICENSE'))
  } finally {
    rmSync(staging, { recursive: true, force: true })
  }
}

async function pythonArchive(target: keyof typeof lock.targets, cache: string): Promise<string> {
  const artifact = lock.targets[target]
  const filename = `cpython-${lock.pythonVersion}+${lock.pythonRelease}-${artifact.pythonTarget}-install_only_stripped.tar.gz`
  return downloadPrimaryRuntimeAsset(`https://github.com/astral-sh/python-build-standalone/releases/download/${lock.pythonRelease}/${encodeURIComponent(filename)}`, artifact.pythonSha256, cache)
}

/**
 * Identify the inputs that assemble one target's payload, excluding unrelated target locks.
 * @param target - Runtime target whose archives are installed.
 * @param runtimeLock - Locked interpreter and wheel inputs.
 * @param pnpmVersion - Package-manager version copied into the payload.
 * @returns SHA-256 payload identity for installation reuse.
 */
export function primaryRuntimePayloadDigest(
  target: keyof typeof lock.targets, runtimeLock: typeof lock, pnpmVersion: string | undefined,
): string {
  const { pythonVersion, pythonRelease, nodeVersion, wheels, pythonPackages } = runtimeLock
  // Identity preserves key order within the selected target, wheel records and distribution map, plus wheel-entry order.
  // Bump format when extraction or assembly changes payload bytes without changing locked inputs.
  return createHash('sha256').update(JSON.stringify({
    format: 8, target, pythonVersion, pythonRelease, nodeVersion: pnpmVersion === undefined ? undefined : nodeVersion,
    artifact: runtimeLock.targets[target], wheels, pythonPackages, pnpm: pnpmVersion,
  })).digest('hex')
}

/**
 * Unpack a locked library wheel, retaining auxiliary scripts in its distribution data directory.
 * @param archive - Hash-verified wheel archive.
 * @param destination - Absolute site-packages directory.
 * @returns Resolves after extraction without command wrappers; rejects other wheel installation schemes.
 */
export async function unpackPrimaryRuntimeWheel(archive: string, destination: string): Promise<void> {
  await extractZip(archive, {
    dir: destination,
    onEntry: (entry) => {
      const [directory, scheme] = entry.fileName.split('/')
      if (directory?.endsWith('.data') && scheme !== '' && scheme !== 'scripts') {
        throw new Error(`primary runtime: wheel requires unsupported installation paths: ${entry.fileName}`)
      }
    },
  })
}

/**
 * Remove packages bundled directly under pnpm's dist/node_modules whose npm `os`/`cpu` fields exclude the target.
 * The pnpm tarball carries every platform's optional native packages, such as `@reflink/reflink-darwin-x64`.
 * Nested node_modules and the `libc` field are not inspected; pnpm 11 bundles neither nested native packages nor Linux variants.
 * @param pnpm - Unpacked pnpm package directory.
 * @param platform - Target Node.js platform.
 * @param arch - Target Node.js architecture.
 * @throws When a bundled package manifest is missing or has invalid `os`/`cpu` fields.
 */
export function prunePnpmForeignNativePackages(pnpm: string, platform: NodeJS.Platform, arch: NodeJS.Architecture): void {
  const modules = join(pnpm, 'dist', 'node_modules')
  const directories = (parent: string): string[] => readdirSync(parent, { withFileTypes: true })
    .filter(entry => entry.isDirectory() && entry.name !== '.bin').map(entry => join(parent, entry.name))
  for (const directory of directories(modules).flatMap(entry => basename(entry).startsWith('@') ? directories(entry) : [entry])) {
    const { os, cpu } = JSON.parse(readFileSync(join(directory, 'package.json'), 'utf8')) as { os?: unknown; cpu?: unknown }
    let admitted: boolean
    try { admitted = acceptsNpmPlatform(os, platform) && acceptsNpmPlatform(cpu, arch) } catch (error) {
      throw new Error(`primary runtime: ${directory}/package.json: ${(error as Error).message}`, { cause: error })
    }
    if (!admitted) rmSync(directory, { recursive: true })
  }
}

/** A locked interpreter and wheel target. */
export type PrimaryRuntimeTarget = keyof typeof lock.targets

/** Resource preparation inputs shared by builds and explicit SDK downloads. */
export interface PreparePrimaryRuntimeOptions {
  /** Target whose archives and wheels are downloaded. */
  readonly target: PrimaryRuntimeTarget
  /** Resource directory receiving primary-runtime/. */
  readonly output: string
  /** SHA-256-addressed archive cache. */
  readonly cache: string
  /** Carrier release recorded in the legacy desktopVersion manifest field. */
  readonly version: string
  /** Locked npm pnpm tarball for installed carriers; build hosts otherwise copy their installed pnpm. */
  readonly pnpmArchive?: RuntimeNpmArchive
  /** Omit Node.js and pnpm for carriers providing only Python. */
  readonly pythonOnly?: boolean
  /** Reuse an already-materialized primary-runtime when its manifest digest and required files match. */
  readonly reuse?: boolean
  /** Ignore reusable prepared output and rebuild from verified archives. */
  readonly force?: boolean
}

const SMOKE_STAMP_FILENAME = '.primary-runtime-smoke.json'
const PREPARE_LOCK_FILENAME = '.primary-runtime.lock'

interface FileFingerprint {
  readonly size: number
  readonly mtimeMs: number
}

interface PrimaryRuntimeSmokeStamp {
  readonly schemaVersion: 1
  readonly payloadDigest: string
  readonly platform: PrimaryRuntimeManifest['platform']
  readonly arch: PrimaryRuntimeManifest['arch']
  readonly desktopVersion: string
  readonly smokeScriptSha256: string
  readonly python: FileFingerprint
  readonly node?: FileFingerprint
  readonly pnpm?: FileFingerprint
}

function resolveTargetPlatformArch(target: PrimaryRuntimeTarget): { platform: 'darwin' | 'linux' | 'win32'; arch: 'x64' | 'arm64' } {
  let platform: 'darwin' | 'linux' | 'win32' = 'darwin'
  if (target.startsWith('win-')) platform = 'win32'
  else if (target.startsWith('linux-')) platform = 'linux'
  const [, arch] = target.split('-')
  if (arch !== 'x64' && arch !== 'arm64') throw new Error(`primary runtime: unsupported architecture for ${target}`)
  return { platform, arch }
}

function resolvePnpmVersion(options: Pick<PreparePrimaryRuntimeOptions, 'pnpmArchive' | 'pythonOnly'>): string | undefined {
  if (options.pythonOnly) return undefined
  if (options.pnpmArchive !== undefined) return options.pnpmArchive.version
  const pnpmManifest = createRequire(import.meta.url).resolve('pnpm')
  return (JSON.parse(readFileSync(pnpmManifest, 'utf8')) as { version: string }).version
}

function fileFingerprint(path: string): FileFingerprint | undefined {
  try {
    const info = statSync(path)
    if (!info.isFile()) return undefined
    return { size: info.size, mtimeMs: Math.trunc(info.mtimeMs) }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined
    throw error
  }
}

function sameFingerprint(left: FileFingerprint | undefined, right: FileFingerprint | undefined): boolean {
  if (left === undefined || right === undefined) return left === right
  return left.size === right.size && left.mtimeMs === right.mtimeMs
}

function smokeScriptDigest(): string {
  return createHash('sha256').update(readFileSync(join(import.meta.dirname, 'smoke.py'))).digest('hex')
}

function smokeStampPath(root: string): string {
  return join(dirname(resolve(root)), SMOKE_STAMP_FILENAME)
}

function hasValidPosixPythonAliases(pythonPath: string, pythonVersion: string): boolean {
  const interpreter = `python${pythonVersion.split('.').slice(0, 2).join('.')}`
  try {
    for (const name of ['python', 'python3']) {
      const aliasPath = join(dirname(pythonPath), name)
      if (!lstatSync(aliasPath).isSymbolicLink() || readlinkSync(aliasPath) !== interpreter) return false
    }
    return lstatSync(join(dirname(pythonPath), interpreter)).isFile()
  } catch (_missingAlias) {
    // Missing or unreadable interpreter alias fails reuse so the payload rebuilds cleanly.
    return false
  }
}

/**
 * Check whether an existing prepared primary-runtime matches the requested target, lock, and integrity probes.
 * @param destination - Existing primary-runtime directory.
 * @param options - Requested target, carrier version, and component options.
 * @returns True when the existing payload can be reused without re-extracting archives.
 */
export function canReusePreparedPrimaryRuntime(
  destination: string,
  options: Pick<PreparePrimaryRuntimeOptions, 'target' | 'version' | 'pnpmArchive' | 'pythonOnly'>,
): boolean {
  const manifestPath = join(destination, 'runtime.json')
  if (!existsSync(manifestPath)) return false
  let manifest: PrimaryRuntimeManifest
  try {
    manifest = parsePrimaryRuntime(JSON.parse(readFileSync(manifestPath, 'utf8')))
  } catch (_invalidManifest) {
    // Unparseable or outdated runtime.json forces a clean rebuild.
    return false
  }
  const { platform, arch } = resolveTargetPlatformArch(options.target)
  const pnpmVersion = resolvePnpmVersion(options)
  const expectedDigest = primaryRuntimePayloadDigest(options.target, lock, pnpmVersion)
  if (
    manifest.platform !== platform
    || manifest.arch !== arch
    || manifest.desktopVersion !== options.version
    || manifest.payloadDigest !== expectedDigest
    || manifest.python !== lock.pythonVersion
    || manifest.node !== (pnpmVersion === undefined ? undefined : lock.nodeVersion)
    || manifest.pnpm !== pnpmVersion
    || JSON.stringify(manifest.pythonPackages) !== JSON.stringify(lock.pythonPackages)
  ) {
    return false
  }
  const entries = workspaceDependencyPaths(destination, manifest)
  if (fileFingerprint(entries.python) === undefined) return false
  try {
    if (!statSync(entries.pythonPackages).isDirectory()) return false
  } catch (_missingPackages) {
    // Missing site-packages directory triggers a full rebuild.
    return false
  }
  if (manifest.platform !== 'win32' && !hasValidPosixPythonAliases(entries.python, manifest.python)) return false
  if (entries.node !== undefined && fileFingerprint(entries.node) === undefined) return false
  if (entries.pnpm !== undefined && fileFingerprint(entries.pnpm) === undefined) return false
  return true
}

/**
 * Check whether the current primary-runtime already passed smoke verification for its exact binaries and smoke script.
 * @param root - Prepared primary-runtime directory.
 * @returns True when the sibling verification stamp matches the payload manifest, interpreter stats, and smoke.py hash.
 */
export function isPrimaryRuntimeSmokeVerified(root: string): boolean {
  const stampFile = smokeStampPath(root)
  if (!existsSync(stampFile)) return false
  let manifest: PrimaryRuntimeManifest
  let stamp: Partial<PrimaryRuntimeSmokeStamp>
  try {
    manifest = parsePrimaryRuntime(JSON.parse(readFileSync(join(root, 'runtime.json'), 'utf8')))
    stamp = JSON.parse(readFileSync(stampFile, 'utf8')) as Partial<PrimaryRuntimeSmokeStamp>
  } catch (_invalidStamp) {
    // Corrupt manifest or smoke stamp falls back to running full verification.
    return false
  }
  if (
    stamp.schemaVersion !== 1
    || manifest.payloadDigest === undefined
    || stamp.payloadDigest !== manifest.payloadDigest
    || stamp.platform !== manifest.platform
    || stamp.arch !== manifest.arch
    || stamp.desktopVersion !== manifest.desktopVersion
    || stamp.smokeScriptSha256 !== smokeScriptDigest()
  ) {
    return false
  }
  const entries = workspaceDependencyPaths(root, manifest)
  if (!sameFingerprint(stamp.python, fileFingerprint(entries.python))) return false
  if (entries.node !== undefined && !sameFingerprint(stamp.node, fileFingerprint(entries.node))) return false
  if (entries.pnpm !== undefined && !sameFingerprint(stamp.pnpm, fileFingerprint(entries.pnpm))) return false
  return true
}

/**
 * Record a sibling verification stamp outside primary-runtime so signed payload contents remain untouched.
 * @param root - Verified primary-runtime directory.
 */
export function recordPrimaryRuntimeSmokeVerified(root: string): void {
  const manifest = parsePrimaryRuntime(JSON.parse(readFileSync(join(root, 'runtime.json'), 'utf8')))
  if (manifest.payloadDigest === undefined) return
  const entries = workspaceDependencyPaths(root, manifest)
  const python = fileFingerprint(entries.python)
  if (python === undefined) return
  const node = entries.node === undefined ? undefined : fileFingerprint(entries.node)
  const pnpm = entries.pnpm === undefined ? undefined : fileFingerprint(entries.pnpm)
  const stamp: PrimaryRuntimeSmokeStamp = {
    schemaVersion: 1,
    payloadDigest: manifest.payloadDigest,
    platform: manifest.platform,
    arch: manifest.arch,
    desktopVersion: manifest.desktopVersion,
    smokeScriptSha256: smokeScriptDigest(),
    python,
    ...(node === undefined ? {} : { node }),
    ...(pnpm === undefined ? {} : { pnpm }),
  }
  const target = smokeStampPath(root)
  const temporary = join(dirname(target), `.${randomUUID()}.smoke.tmp`)
  try {
    writeFileSync(temporary, `${JSON.stringify(stamp, undefined, 2)}\n`)
    renameSync(temporary, target)
  } finally {
    rmSync(temporary, { force: true })
  }
}

async function withPrimaryRuntimeLock<T>(runtimeDir: string, operation: () => Promise<T>): Promise<T> {
  mkdirSync(runtimeDir, { recursive: true })
  const lockPath = join(runtimeDir, PREPARE_LOCK_FILENAME)
  let descriptor: number
  try {
    descriptor = openSync(lockPath, 'wx', 0o600)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
    const owner = Number.parseInt(readFileSync(lockPath, 'utf8').trim(), 10)
    let active = !Number.isSafeInteger(owner) || owner <= 0
    if (!active) {
      try {
        process.kill(owner, 0)
        active = true
      } catch (signalError) {
        active = (signalError as NodeJS.ErrnoException).code !== 'ESRCH'
      }
    }
    if (active) throw new Error(`primary runtime: another preparation process (${String(owner)}) is active in ${runtimeDir}`)
    rmSync(lockPath, { force: true })
    descriptor = openSync(lockPath, 'wx', 0o600)
  }
  try {
    writeSync(descriptor, `${String(process.pid)}\n`)
    fsyncSync(descriptor)
    return await operation()
  } finally {
    closeSync(descriptor)
    rmSync(lockPath, { force: true })
  }
}

/**
 * Materialize locked interpreters and libraries without executing target code.
 * @param options - Explicit target and carrier-owned output locations.
 * @returns Resolves after the complete payload is present at the output directory.
 */
export async function preparePrimaryRuntime(options: PreparePrimaryRuntimeOptions): Promise<void> {
  const { target } = options
  const paths = { runtime: resolve(options.output), downloads: resolve(options.cache) }
  mkdirSync(paths.runtime, { recursive: true })
  mkdirSync(paths.downloads, { recursive: true })
  const force = options.force === true || process.env.DSH_FORCE_PRIMARY_RUNTIME === '1'
  const destination = join(paths.runtime, 'primary-runtime')
  await withPrimaryRuntimeLock(paths.runtime, async () => {
    if (options.reuse === true && !force && canReusePreparedPrimaryRuntime(destination, options)) {
      return
    }
    rmSync(smokeStampPath(destination), { force: true })
    const staging = mkdtempSync(join(paths.runtime, '.primary-runtime-staging-'))
    const previous = join(staging, 'previous')
    let preservePrevious = false
    try {
      const output = join(staging, 'payload')
      const dependencies = join(output, 'dependencies')
      mkdirSync(dependencies, { recursive: true })
      const { platform, arch } = resolveTargetPlatformArch(target)
      let pnpmVersion: string | undefined
      if (!options.pythonOnly) {
        const node = join(dependencies, 'node')
        await downloadNodeRuntime(target, node, paths.downloads)
        mkdirSync(join(node, 'node_modules'))
        writeFileSync(join(node, 'node_modules', 'README.txt'), 'Reserved for bundled Node packages. pnpm uses its default installation directories.\n')
        if (options.pnpmArchive !== undefined) {
          pnpmVersion = options.pnpmArchive.version
          await downloadRuntimeNpmPackage(options.pnpmArchive, join(dependencies, 'pnpm'), paths.downloads)
        } else {
          const pnpmManifest = createRequire(import.meta.url).resolve('pnpm')
          pnpmVersion = (JSON.parse(readFileSync(pnpmManifest, 'utf8')) as { version: string }).version
          await cp(dirname(pnpmManifest), join(dependencies, 'pnpm'), { recursive: true, dereference: true })
        }
        prunePnpmForeignNativePackages(join(dependencies, 'pnpm'), platform, arch)
      }
      await extractTar({ file: await pythonArchive(target, paths.downloads), cwd: dependencies })
      const manifest: PrimaryRuntimeManifest = {
        desktopVersion: options.version,
        platform,
        arch,
        payloadDigest: primaryRuntimePayloadDigest(target, lock, pnpmVersion),
        python: lock.pythonVersion,
        ...(pnpmVersion === undefined ? {} : { node: lock.nodeVersion, pnpm: pnpmVersion }),
        pythonPackages: lock.pythonPackages,
      }
      const entries = workspaceDependencyPaths(output, manifest)
      for (const wheel of [...lock.targets[target].wheels, ...lock.wheels]) {
        await unpackPrimaryRuntimeWheel(await downloadPrimaryRuntimeAsset(wheel.url, wheel.sha256, paths.downloads), entries.pythonPackages)
      }
      prunePrimaryRuntimePythonTests(entries.pythonPackages)
      writeFileSync(join(output, 'runtime.json'), `${JSON.stringify(manifest, undefined, 2)}\n`)
      const replacement = platform === 'win32' ? output : join(staging, 'ready')
      if (platform !== 'win32') await copyPrimaryRuntime(output, replacement, manifest)
      if (existsSync(destination)) {
        renameSync(destination, previous)
        preservePrevious = true
      }
      try {
        renameSync(replacement, destination)
        preservePrevious = false
      } catch (error) {
        if (!preservePrevious) throw error
        try {
          if (existsSync(destination)) throw new Error('Runtime destination is occupied')
          renameSync(previous, destination)
          preservePrevious = false
        } catch (restoreError) {
          throw new AggregateError([error, restoreError], 'Cannot restore the previous runtime; recover it from ' + previous)
        }
        throw error
      }
    } finally {
      if (!preservePrevious) rmSync(staging, { recursive: true, force: true })
    }
  })
}

/**
 * Execute the native payload's interpreters, package manager and Python libraries.
 * @param root - Final payload directory, including any platform signatures.
 * @param environment - Scrubbed subprocess environment; defaults to excluding credential-shaped names.
 * @param options - Optional reuse of a matching sibling smoke verification stamp.
 */
export function smokePrimaryRuntime(
  root: string,
  environment: NodeJS.ProcessEnv = Object.fromEntries(
    Object.entries(process.env).filter(([name]) => !/(?:KEY|SECRET|TOKEN|PASSWORD)/iu.test(name)),
  ),
  options: { reuseVerified?: boolean } = {},
): void {
  const manifest = parsePrimaryRuntime(JSON.parse(readFileSync(join(root, 'runtime.json'), 'utf8')))
  if (manifest.platform !== process.platform || manifest.arch !== process.arch) return
  if (Object.keys(manifest.pythonPackages).length === 0) throw new Error('primary runtime: missing Python distribution versions; prepare the payload before running its smoke checks.')
  const entries = workspaceDependencyPaths(root, manifest)
  if (manifest.platform !== 'win32') {
    const interpreter = `python${manifest.python.split('.').slice(0, 2).join('.')}`
    for (const name of ['python', 'python3']) {
      const path = join(dirname(entries.python), name)
      if (!lstatSync(path).isSymbolicLink() || readlinkSync(path) !== interpreter) {
        throw new Error(`primary runtime: Python commands must be relative aliases of ${interpreter}`)
      }
    }
    if (!lstatSync(join(dirname(entries.python), interpreter)).isFile()) throw new Error('primary runtime: versioned Python must be a regular file')
  }
  if (options.reuseVerified === true && process.env.DSH_FORCE_PRIMARY_RUNTIME !== '1' && isPrimaryRuntimeSmokeVerified(root)) {
    return
  }
  const execOptions = { stdio: 'inherit', timeout: 120_000, env: environment } as const
  execFileSync(entries.python, ['-I', '-B', '-c', 'import decimal, xml.parsers.expat, lzma, uuid, numpy, pandas; assert numpy.arange(4).sum() == 6; assert pandas.DataFrame({"n": [1, 2]}).n.sum() == 3'], execOptions)
  execFileSync(entries.python, ['-I', '-B', join(import.meta.dirname, 'smoke.py'), JSON.stringify(manifest.pythonPackages),
    manifest.python], execOptions)
  execFileSync(entries.python, ['-I', '-B', '-m', 'pip', 'check'], execOptions)
  if (entries.node !== undefined) execFileSync(entries.node, ['-e', `if (process.versions.node !== ${JSON.stringify(manifest.node)}) process.exit(1)`], execOptions)
  if (entries.pnpm !== undefined && entries.node !== undefined) execFileSync(entries.node, [entries.pnpm, '--version'], execOptions)
  recordPrimaryRuntimeSmokeVerified(root)
}

if (import.meta.main) {
  const { values } = parseArgs({ options: {
    target: { type: 'string' }, output: { type: 'string' }, cache: { type: 'string' },
    'python-only': { type: 'boolean', default: false },
  } })
  if (!values.target || !Object.hasOwn(lock.targets, values.target) || !values.output) {
    throw new Error(`Usage: pnpm run prepare:primary-runtime --target <${Object.keys(lock.targets).join('|')}> --output <directory> [--cache <directory>] [--python-only]`)
  }
  const { version } = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')) as { version: string }
  const output = resolve(values.output)
  await preparePrimaryRuntime({
    target: values.target as PrimaryRuntimeTarget, output,
    cache: values.cache ?? join(tmpdir(), 'dsh-primary-runtime-downloads'), version,
    pythonOnly: values['python-only'],
  })
  smokePrimaryRuntime(join(output, 'primary-runtime'))
}
