/** Desktop profile initialization and native recovery. */

import {
  existsSync,
  fsyncSync,
  lstatSync,
  mkdirSync,
  openSync,
  realpathSync,
  closeSync,
  readFileSync,
  unlinkSync,
  writeFileSync,
  writeSync,
} from 'node:fs'
import { join, resolve } from 'node:path'
import type { NativeTheme } from 'electron'
import {
  DESKTOP_HOST_PACKAGE,
  desktopCorePackageOverrides,
  verifyDesktopCorePackageSet,
} from './core-package-set.ts'
import type { DesktopPaths } from './paths.ts'
import type { DesktopRelease } from './release.ts'
import { readDesktopRuntime } from './runtime-tree.ts'
import {
  initProfile, readProfileManifest, removeLinkProjections, sanitizeProfile,
  writeProfileBundles,
  composeEntries, loadProfileDirectory, readProfilePatches,
} from '@deepseek-ai/dsh-app-boot'
import { PROFILE_TEMPLATES, type ProfileTemplate } from '@deepseek-ai/dsh-official-bundles'

const PROJECT_NAME = '@deepseek-ai/dsh-desktop-runtime'
const DSH_PACKAGE = '@deepseek-ai/dsh'
const CORE_BUILD_PACKAGE = '@deepseek-ai/dsh-subprocess-local'
const WEB_PROFILE = PROFILE_TEMPLATES.web as ProfileTemplate
// Older profiles selected curation and animation before the Desktop host.
const HOST_PREDECESSORS = new Set([...WEB_PROFILE.bundles, 'dsh-plugin-afp', 'dsh-plugin-visual-curator', 'dsh-boot-animation'])
// 恢复后保留核心应用，但不能重新装载可能导致启动失败的侧栏及其更新器。
const DESKTOP_BUNDLES = [...WEB_PROFILE.bundles, DESKTOP_HOST_PACKAGE]
const RECOVERY_BUNDLES = DESKTOP_BUNDLES.filter(name =>
  name !== 'dsh-better-sidebar' && name !== 'dsh-plugin-better-sidebar-updater')
const WORKSPACE_SETTINGS = 'nodeLinker: hoisted\nautoInstallPeers: false\n'
function writeJson(path: string, value: unknown): void {
  writeFileSync(path, `${JSON.stringify(value, undefined, 2)}\n`, { mode: 0o600 })
}

function workspaceFile(overrides: Readonly<Record<string, string>> = {}): string {
  const entries = Object.entries(overrides).sort(([left], [right]) => left.localeCompare(right))
  const overrideSection = entries.length === 0
    ? ''
    : `overrides:\n${entries.map(([name, spec]) => `  ${JSON.stringify(name)}: ${JSON.stringify(spec)}`).join('\n')}\n`
  if (entries.length === 0) return `packages:\n  - .\n\n${WORKSPACE_SETTINGS}`
  const coreBuildSpec = overrides[CORE_BUILD_PACKAGE]
  const coreBuildKey = coreBuildSpec === undefined
    ? CORE_BUILD_PACKAGE
    : `${CORE_BUILD_PACKAGE}@${coreBuildSpec.replace('file:./', 'file:')}`
  return `packages:\n  - .\n\n${overrideSection}${WORKSPACE_SETTINGS}allowBuilds:\n  node-pty: true\n  koffi: false\n  fs-ext: true\n  ${JSON.stringify(coreBuildKey)}: true\n  '@google/genai': false\n  protobufjs: false\n  node-addon-require-builtin: false\n`
}

function migrateProfileSettings(projectDir: string): void {
  const path = join(projectDir, 'pnpm-workspace.yaml')
  if (!existsSync(path)) return
  const legacy = `packages:\n  - .\n\n${WORKSPACE_SETTINGS}strictDepBuilds: true\nallowBuilds:\n  node-pty: true\n  koffi: true\n  fs-ext: true\n  "${CORE_BUILD_PACKAGE}": true\n  '@google/genai': false\n  protobufjs: false\n  node-addon-require-builtin: false\n`
  if (readFileSync(path, 'utf8').replaceAll('\r\n', '\n') === legacy) {
    writeFileSync(path, workspaceFile())
  }
}

/** Initializes the Desktop profile and disables third-party bundles during recovery. */
export class DesktopProjectManager {
  /**
   * @param paths - Electron-owned package state and reserved desktop profile paths.
   * @param runtime - location of the bundled application runtime.
   */
  constructor(
    readonly paths: DesktopPaths,
    readonly runtime: { readonly dsh: string },
  ) {}

  /**
   * Back up the profile patch and disable third-party bundles without loading application resources.
   * The caller must stop the Host first.
   * @returns Backup path after the locked profile write, or undefined if the patch was absent.
   */
  async disableAllPlugins(): Promise<string | undefined> {
    return this.withLock(() => sanitizeProfile('dsh', this.paths.profile, RECOVERY_BUNDLES))
  }

  /**
   * Load application metadata and prepare the external plugin profile without installing packages.
   */
  async applyRelease(): Promise<void> {
    await this.withLock(() => {
      // Validation only: an unreadable or mismatched runtime descriptor stops preparation before the Host starts.
      readDesktopRuntime(this.runtime.dsh)
      migrateProfileSettings(this.paths.profile)
      createPluginProfile(this.paths.profile)
      removeLinkProjections(this.paths.profile)
    })
  }

  /**
   * Read presentation hints from the effective profile before loading the application document.
   * Theme expressions remain Host-owned; only a literal preference supplies an early hint.
   * @returns Animation enablement including feature/home overrides, and an optional literal theme preference.
   */
  startupPresentation(): { animationEnabled: boolean; themePreference: NativeTheme['themeSource'] | undefined } {
    const installAnchor = join(this.runtime.dsh, 'node_modules', '@deepseek-ai/dsh/package.json')
    const runtimeVersion = readProfileManifest('dsh', join(this.runtime.dsh, 'node_modules', '@deepseek-ai/dsh-app-boot')).version
    if (runtimeVersion === undefined) throw new Error('desktop project: bundled app-boot package has no version')
    const profile = loadProfileDirectory('dsh', this.paths.profile, installAnchor, { runtimeVersion })
    const entries = composeEntries([readProfilePatches('dsh', {
      name: 'desktop', dir: profile.dir, patchPath: profile.patchPath, installAnchor,
      cwd: process.cwd(), home: resolve(this.paths.profile, '..', '..'),
      startedBundles: profile.layers.map(layer => layer.packageName),
      overlayPaths: [], telemetryDisabledEnv: process.env.DSH_TELEMETRY_DISABLED,
    }, profile)])
    const config: unknown = entries.find(row => row.name === '@deepseek-ai/dsh-client-ui-theme' && !row.disabled)?.config
    const preference = typeof config === 'object' && config !== null && 'preference' in config ? config.preference : undefined
    return {
      animationEnabled: entries.some(row => row.id === 'dsh-boot-animation' && !row.disabled),
      themePreference: preference === 'light' || preference === 'dark' || preference === 'system' ? preference : undefined,
    }
  }

  private async withLock<T>(operation: () => T | Promise<T>): Promise<T> {
    mkdirSync(this.paths.profile, { recursive: true, mode: 0o700 })
    const lockPath = join(realpathSync(this.paths.profile), 'lock')
    let descriptor: number
    try {
      descriptor = openSync(lockPath, 'wx', 0o600)
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'EEXIST') {
        const lock = lstatSync(lockPath)
        if (lock.isSymbolicLink() || !lock.isFile()) {
          throw new Error('desktop project: profile lock is not a regular file')
        }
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
        if (active) throw new Error('desktop project: another profile operation is active')
        unlinkSync(lockPath)
        descriptor = openSync(lockPath, 'wx', 0o600)
      } else {
        throw error
      }
    }
    try {
      writeSync(descriptor, `${String(process.pid)}\n`)
      fsyncSync(descriptor)
      return await operation()
    } finally {
      closeSync(descriptor)
      unlinkSync(lockPath)
    }
  }
}

/** Create build-only project metadata for materializing the signed runtime. */
export function createRuntimeProjectMetadata(projectDir: string, release: DesktopRelease): void {
  mkdirSync(projectDir, { recursive: true, mode: 0o700 })
  const packageSet = verifyDesktopCorePackageSet(projectDir, release.version)
  const manifest = {
    name: PROJECT_NAME,
    private: true,
    version: '0.0.0',
    dependencies: desktopCorePackageOverrides(packageSet),
    dsh: { profile: { bundles: [...DESKTOP_BUNDLES] } },
  }
  writeJson(join(projectDir, 'package.json'), manifest)
  writeFileSync(
    join(projectDir, 'pnpm-workspace.yaml'),
    workspaceFile(desktopCorePackageOverrides(packageSet)),
    { mode: 0o600 },
  )
}

/**
 * Create metadata for the unpackaged development project that links the current workspace.
 * @param projectDir - Disposable development profile directory.
 * @param release - Release identity shared by the linked CLI package and Electron shell.
 */
export function createDevelopmentProjectMetadata(projectDir: string, release: DesktopRelease): void {
  mkdirSync(projectDir, { recursive: true, mode: 0o700 })
  const manifest = {
    name: PROJECT_NAME,
    private: true,
    version: '0.0.0',
    dependencies: {
      [DSH_PACKAGE]: release.version,
      [DESKTOP_HOST_PACKAGE]: release.version,
    },
    dsh: { profile: { bundles: [...DESKTOP_BUNDLES] } },
  }
  writeJson(join(projectDir, 'package.json'), manifest)
  writeFileSync(join(projectDir, 'pnpm-workspace.yaml'), workspaceFile(), { mode: 0o600 })
}

/**
 * Initialize default Desktop bundles once per profile, preserving manifest backups and subsequent bundle choices.
 * @param projectDir - external Desktop profile directory.
 */
export function createPluginProfile(projectDir: string): void {
  initProfile(projectDir, DESKTOP_BUNDLES)
  const manifest = readProfileManifest('dsh', projectDir)
  const bundles = manifest.dsh?.profile?.bundles ?? []
  const gitBackup = join(projectDir, 'package.git-default.backup.json')
  const initializeGit = !existsSync(gitBackup)
  if (initializeGit) {
    writeFileSync(gitBackup, readFileSync(join(projectDir, 'package.json')), { flag: 'wx', mode: 0o600 })
  }
  const addGit = initializeGit && bundles.includes('@deepseek-ai/dsh-web-app')
    && !bundles.includes('@deepseek-ai/dsh-experimental-forge-bundle')
  const nextPromptBackup = join(projectDir, 'package.next-prompt-default.backup.json')
  const initializeNextPrompt = !existsSync(nextPromptBackup)
  if (initializeNextPrompt) {
    writeFileSync(nextPromptBackup, readFileSync(join(projectDir, 'package.json')), { flag: 'wx', mode: 0o600 })
  }
  const addNextPrompt = initializeNextPrompt && bundles.includes('@deepseek-ai/dsh-web-app')
    && !bundles.includes('dsh-plugin-next-prompt')
  const marketBackup = join(projectDir, 'package.plugin-market-default.backup.json')
  const initializeMarket = !existsSync(marketBackup)
  if (initializeMarket) {
    writeFileSync(marketBackup, readFileSync(join(projectDir, 'package.json')), { flag: 'wx', mode: 0o600 })
  }
  const addMarket = initializeMarket && bundles.includes('@deepseek-ai/dsh-web-app')
    && !bundles.includes('@deepseek-ai/dsh-experimental-plugin-market-bundle')
  const promptOptBackup = join(projectDir, 'package.prompt-optimizer-default.backup.json')
  const initializePromptOpt = !existsSync(promptOptBackup)
  if (initializePromptOpt) {
    writeFileSync(promptOptBackup, readFileSync(join(projectDir, 'package.json')), { flag: 'wx', mode: 0o600 })
  }
  const addPromptOpt = initializePromptOpt && bundles.includes('@deepseek-ai/dsh-web-app')
    && !bundles.includes('dsh-plugin-prompt-optimizer')
  const retireDesktop = bundles.includes('@deepseek-ai/dsh-desktop-app')
  const addHost = !bundles.includes(DESKTOP_HOST_PACKAGE)
  if (!addGit && !addNextPrompt && !addMarket && !addPromptOpt && !retireDesktop && !addHost) return
  // 桌面载体由独立 Host 提供；只移除已退役条目，保留用户插件、禁用状态和原始备份。
  const backup = join(projectDir, 'package.desktop-app.backup.json')
  if (retireDesktop && !existsSync(backup)) {
    writeFileSync(backup, readFileSync(join(projectDir, 'package.json')), { flag: 'wx', mode: 0o600 })
  }
  const next = bundles.flatMap((name) => {
    // Forge supplies the standalone bundle's worktree rows; selecting both duplicates their services.
    if (name === '@deepseek-ai/dsh-desktop-app' || addGit && name === '@deepseek-ai/dsh-experimental-tool-worktree') return []
    return addGit && name === '@deepseek-ai/dsh-web-app'
      ? [name, '@deepseek-ai/dsh-experimental-forge-bundle'] : [name]
  })
  if (addMarket) {
    const anchor = ['@deepseek-ai/dsh-experimental-forge-bundle', '@deepseek-ai/dsh-web-app']
      .map(name => next.indexOf(name))
      .find(index => index >= 0)
    next.splice((anchor ?? next.length - 1) + 1, 0, '@deepseek-ai/dsh-experimental-plugin-market-bundle')
  }
  if (addNextPrompt) {
    const anchor = ['dsh-plugin-visual-curator', 'dsh-plugin-afp', '@deepseek-ai/dsh-experimental-forge-bundle', '@deepseek-ai/dsh-web-app']
      .map(name => next.indexOf(name))
      .find(index => index >= 0)
    next.splice((anchor ?? next.length - 1) + 1, 0, 'dsh-plugin-next-prompt')
  }
  if (addPromptOpt) {
    const anchor = ['dsh-plugin-next-prompt', 'dsh-plugin-visual-curator', '@deepseek-ai/dsh-web-app']
      .map(name => next.indexOf(name))
      .find(index => index >= 0)
    next.splice((anchor ?? next.length - 1) + 1, 0, 'dsh-plugin-prompt-optimizer')
  }
  if (addHost) {
    const index = next.findLastIndex(name => HOST_PREDECESSORS.has(name)) + 1
    next.splice(index, 0, DESKTOP_HOST_PACKAGE)
  }
  writeProfileBundles(projectDir, manifest, next)
}
