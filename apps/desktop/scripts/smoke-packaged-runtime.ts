/** Validate the assembled application, including native Office conversion outside ASAR. */
import { dirname, join } from 'node:path'
import { readFile } from 'node:fs/promises'
import { parseArgs } from 'node:util'
import { load } from 'js-yaml'
import { z } from 'zod'
import { desktopArtifactOutput, desktopTargetPlatform, resolveDesktopBuildTarget, resolveDesktopTargetBuildPaths, unpackedDesktopPaths } from './desktop-build-paths.mjs'
import { readDesktopRuntime, verifyDesktopRuntime } from '../src/runtime-tree.ts'
import { verifyWindowsCode } from './windows-runtime-signature.mjs'
import { smokePreparedRuntime } from './smoke-prepared-runtime.ts'
import { resolveDesktopPackageTarget } from './package-target.ts'
import { resolveDesktopAppId } from './desktop-release-environment.mjs'
import { verifyMacOSAdHocUpdateSignature } from './verify-macos-signature.mjs'
import { resolveDesktopAutoUpdateConfig } from '@deepseek-ai/dsh-desktop-publisher/desktop-auto-update-environment.mjs'

const paths = resolveDesktopTargetBuildPaths()
const { values } = parseArgs({ options: { unsigned: { type: 'boolean', default: false }, 'skip-notarization': { type: 'boolean', default: false } }, allowPositionals: false })
const target = resolveDesktopBuildTarget()
const { platform, arch } = desktopTargetPlatform(target)
const artifacts = desktopArtifactOutput(paths, { unsigned: values.unsigned, skipNotarization: values['skip-notarization'] }).directory
const { resources, executable } = unpackedDesktopPaths(artifacts, target)
if (process.env.DSH_DESKTOP_UPDATE_PROVIDER === 'github'
  && (!values.unsigned || process.env.DSH_DESKTOP_UNSIGNED_UPDATES === '1')) {
  const update = resolveDesktopAutoUpdateConfig(process.env, platform, arch)
  z.object({ provider: z.literal('generic'), url: z.literal(update.publicUrl), channel: z.literal(update.channel),
    useMultipleRangeRequest: z.literal(false) }).parse(load(await readFile(join(resources, 'app-update.yml'), 'utf8')))
  console.log(`Packaged ${target} GitHub update config: single Range requests verified.`)
}
const descriptor = await verifyDesktopRuntime(paths.dsh, readDesktopRuntime(paths.dsh).release.version,
  resolveDesktopPackageTarget(target))
if (platform === 'win32' && !values.unsigned) await verifyWindowsCode(dirname(resources))
if (platform === 'darwin' && values.unsigned && process.env.DSH_DESKTOP_UNSIGNED_UPDATES === '1') {
  verifyMacOSAdHocUpdateSignature(dirname(dirname(resources)), resolveDesktopAppId(process.env))
}
await smokePreparedRuntime(join(resources, 'app.asar', 'dsh'), executable, join(resources, 'runtime'), descriptor)
