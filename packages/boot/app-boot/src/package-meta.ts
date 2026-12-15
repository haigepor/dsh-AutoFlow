/** Read plugin display text and icons through exported resources without evaluating plugin code. */

import { existsSync, readdirSync, readFileSync, realpathSync, statSync } from 'node:fs'
import { readdir, readFile } from 'node:fs/promises'
import { dirname, extname, isAbsolute, join, relative, resolve, sep, win32 } from 'node:path'
import { fileURLToPath } from 'node:url'
import { ModuleLoader } from '@deepseek-ai/cordis-plugin-loader'
import type { LocalizedText, PluginLocalizedMeta } from '@deepseek-ai/dsh-package-manifest'
import { barePackageName } from './profile-resolution/resolver.ts'
import { realModuleFile } from './profile-resolution/legacy-links.ts'

const LANGUAGE_ID = /^[A-Za-z]{2,8}(?:-[A-Za-z0-9]{1,8})*$/u

type DisplayFields = Record<'title' | 'description', string | undefined>

/** Maximum raw icon bytes admitted to plugin metadata. */
const MAX_ICON_BYTES = 256 * 1024
const ICON_MEDIA_TYPES = new Map([
  ['.svg', 'image/svg+xml'], ['.png', 'image/png'], ['.jpg', 'image/jpeg'],
  ['.jpeg', 'image/jpeg'], ['.webp', 'image/webp'],
])

/** Validated package-local image bytes; consumers choose their delivery URL. */
export interface PluginIcon {
  /** Image media type selected from the declared file extension. */
  readonly contentType: string
  /** Image bytes limited to 256 KiB. */
  readonly bytes: Buffer
}

/** Read a manifest-relative icon without executing plugin code.
 * @param value Declared relative image path.
 * @param manifestPath Absolute path of the owning manifest.
 * @returns Validated image bytes, or undefined when no icon is declared.
 */
export function readPluginIcon(value: unknown, manifestPath: string): PluginIcon | undefined {
  const icon = textOf(value, `${manifestPath}: icon`)
  if (icon === undefined) return undefined
  if (isAbsolute(icon) || win32.isAbsolute(icon) || /^[A-Za-z][A-Za-z\d+.-]*:/u.test(icon)) {
    throw new Error(`${manifestPath}: icon must be a relative file path`)
  }
  const mediaType = ICON_MEDIA_TYPES.get(extname(icon).toLowerCase())
  if (mediaType === undefined) throw new Error(`${manifestPath}: icon must be SVG, PNG, JPEG, or WebP`)
  const directory = realpathSync(dirname(manifestPath))
  const file = realpathSync(resolve(directory, icon))
  const local = relative(directory, file)
  if (local === '..' || local.startsWith(`..${sep}`) || isAbsolute(local)) {
    throw new Error(`${manifestPath}: icon must remain inside its manifest directory`)
  }
  const stat = statSync(file)
  if (!stat.isFile()) throw new Error(`${manifestPath}: icon must be a regular file`)
  if (stat.size > MAX_ICON_BYTES) throw new Error(`${manifestPath}: icon exceeds 256 KiB`)
  const bytes = readFileSync(file)
  if (bytes.length > MAX_ICON_BYTES) throw new Error(`${manifestPath}: icon exceeds 256 KiB`)
  return { contentType: mediaType, bytes }
}

function iconOf(
  specifier: string, packageName: string, parentURL: string, manifestPath: string | undefined,
  value: unknown, iconURL?: (icon: PluginIcon) => string,
): string | undefined {
  const icon = manifestPath === undefined ? undefined : textOf(value, `${manifestPath}: icon`)
  let target: string
  // Diagnostics name the file the author edits: the declaring manifest or the exported image.
  let label: string
  if (manifestPath !== undefined && icon !== undefined) {
    if (isAbsolute(icon) || win32.isAbsolute(icon) || /^[A-Za-z][A-Za-z\d+.-]*:/u.test(icon)) {
      throw new Error(`${manifestPath}: icon must be a relative file path`)
    }
    label = manifestPath
    const root = realpathSync(dirname(manifestPath))
    target = resolve(root, icon)
    const local = relative(root, realModuleFile(target))
    if (local === '..' || local.startsWith(`..${sep}`) || isAbsolute(local)) {
      throw new Error(`${label}: icon must remain inside its manifest directory`)
    }
  } else {
    const exported = optionalResourcePath(`${specifier}/icon`, parentURL)
    if (exported === undefined) return undefined
    target = label = exported
    assertPackageOwned(realModuleFile(target), packageName)
  }
  const mediaType = ICON_MEDIA_TYPES.get(extname(target).toLowerCase())
  if (mediaType === undefined) throw new Error(`${label}: icon must be SVG, PNG, JPEG, or WebP`)
  const file = realModuleFile(target)
  const stat = statSync(file)
  if (!stat.isFile()) throw new Error(`${label}: icon must be a regular file`)
  if (stat.size > MAX_ICON_BYTES) throw new Error(`${label}: icon exceeds 256 KiB`)
  const bytes = readFileSync(file)
  if (bytes.length > MAX_ICON_BYTES) throw new Error(`${label}: icon exceeds 256 KiB`)
  return iconURL === undefined ? `data:${mediaType};base64,${bytes.toString('base64')}` : iconURL({ contentType: mediaType, bytes })
}

/** Require an ancestor of the real file whose package.json names the owning package. */
function assertPackageOwned(file: string, name: string): void {
  for (let directory = dirname(file); ; directory = dirname(directory)) {
    const manifest = join(directory, 'package.json')
    if (existsSync(manifest) && readObject(manifest).name === name) return
    if (dirname(directory) === directory) throw new Error(`${file}: icon must remain inside its package directory`)
  }
}

/**
 * Resolve a plugin resource through the active Node ESM resolver without evaluating it.
 * @param specifier - plugin module or exported resource specifier.
 * @param parentURL - owning module-resolution base.
 * @returns the local filesystem path selected by Node and the active profile.
 * @throws when the resolver is unavailable or the resource cannot resolve to a local file.
 */
export function resolvePluginResource(specifier: string, parentURL: string): string {
  const loader = ModuleLoader.fromInternal()
  if (loader === undefined) throw new Error('Plugin metadata requires the Node module resolver')
  const result = loader.version === 'v2'
    ? loader.resolveSync(parentURL, { specifier, attributes: {} })
    : loader.resolveSync(specifier, parentURL, {})
  return fileURLToPath(result.url)
}

function missingResource(error: unknown): boolean {
  const code = (error as NodeJS.ErrnoException | null)?.code
  return code === 'ERR_PACKAGE_PATH_NOT_EXPORTED' || code === 'ERR_MODULE_NOT_FOUND'
    || code === 'MODULE_NOT_FOUND' || code === 'ENOENT' || code === 'ENOTDIR'
}

function optionalResourcePath(specifier: string, parentURL: string): string | undefined {
  try {
    return resolvePluginResource(specifier, parentURL)
  } catch (error) {
    if (missingResource(error)) return undefined
    throw error
  }
}

function objectOf(value: unknown, path: string): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new Error(`${path} must be an object`)
  }
  return value as Record<string, unknown>
}

function textOf(value: unknown, path: string): string | undefined {
  if (value === undefined) return undefined
  if (typeof value !== 'string' || value.trim() === '') throw new Error(`${path} must be a non-empty string`)
  return value
}

function readObject(file: string): Record<string, unknown> {
  let contents: unknown
  try {
    contents = JSON.parse(readFileSync(file, 'utf8'))
  } catch (error) {
    throw new Error(`${file}: ${String(error)}`)
  }
  return objectOf(contents, file)
}

async function readObjectAsync(file: string): Promise<Record<string, unknown>> {
  let contents: unknown
  try {
    contents = JSON.parse(await readFile(file, 'utf8'))
  } catch (error) {
    throw new Error(`${file}: ${String(error)}`)
  }
  return objectOf(contents, file)
}

function fallbackText(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() !== '' ? value : undefined
}

function* dictionaryFiles(
  names: readonly string[], englishPath: string, specifier: string, parentURL: string,
): IterableIterator<readonly [string, string]> {
  const languages = new Set<string>()
  for (const name of names) {
    if (!name.endsWith('.json')) continue
    const resource = `${specifier}/locale/${name}`
    const language = name.slice(0, -5)
    if (!LANGUAGE_ID.test(language)) throw new Error(`${resource} must use a language id as its filename`)
    const id = language.toLowerCase()
    if (languages.has(id)) throw new Error(`${resource} duplicates locale ${id}`)
    const file = resolvePluginResource(resource, parentURL)
    if (dirname(file) !== dirname(englishPath)) {
      throw new Error(`${resource}: ${file} must share the English locale directory ${dirname(englishPath)}`)
    }
    languages.add(id)
    yield [id, file]
  }
}

function displayFields(parsed: Record<string, unknown>, file: string): DisplayFields {
  const meta = parsed.meta === undefined ? undefined : objectOf(parsed.meta, `${file}: meta`)
  return {
    title: textOf(meta?.title, `${file}: meta.title`),
    description: textOf(meta?.description, `${file}: meta.description`),
  }
}

function dictionariesOf(englishPath: string, specifier: string, parentURL: string): Map<string, DisplayFields> {
  const dictionaries = new Map<string, DisplayFields>()
  const names = readdirSync(dirname(englishPath), { withFileTypes: true }).map(entry => entry.name)
  for (const [id, file] of dictionaryFiles(names, englishPath, specifier, parentURL)) {
    dictionaries.set(id, displayFields(readObject(file), file))
  }
  return dictionaries
}

async function dictionariesOfAsync(englishPath: string, specifier: string, parentURL: string): Promise<Map<string, DisplayFields>> {
  const names = (await readdir(dirname(englishPath), { withFileTypes: true })).map(entry => entry.name)
  const files = [...dictionaryFiles(names, englishPath, specifier, parentURL)]
  const loaded = await Promise.all(
    files.map(async ([id, file]) => [id, displayFields(await readObjectAsync(file), file)] as const),
  )
  return new Map(loaded)
}

function localizedText(
  field: keyof DisplayFields, dictionaries: Map<string, DisplayFields>, fallback: string | undefined, finalFallback: string,
): LocalizedText | undefined {
  const entries = [...dictionaries].flatMap(([language, fields]): [string, string][] => {
    const value = fields[field]
    return value === undefined ? [] : [[language, value]]
  })
  if (entries.length === 0) return fallback
  return { en: fallback ?? finalFallback, ...Object.fromEntries(entries) }
}

function metadataOf(
  specifier: string, packageName: string, parentURL: string, manifestPath: string | undefined,
  manifest: Record<string, unknown> | undefined, dictionaries: Map<string, DisplayFields>, iconURL?: (icon: PluginIcon) => string,
): PluginLocalizedMeta | undefined {
  const title = localizedText('title', dictionaries, fallbackText(manifest?.name), specifier)
  const description = localizedText('description', dictionaries, fallbackText(manifest?.description), '')
  const text = {
    ...title === undefined ? {} : { title },
    ...description === undefined ? {} : { description },
  }
  let icon: string | undefined
  try {
    icon = iconOf(specifier, packageName, parentURL, manifestPath, manifest?.icon, iconURL)
  } catch (error) {
    return { ...text, error: `Plugin metadata for ${specifier}: ${String(error)}` }
  }
  if (title === undefined && description === undefined && icon === undefined) return undefined
  return { ...text, ...icon === undefined ? {} : { icon } }
}

/**
 * Read plugin locale JSON display text and icon without evaluating JavaScript entries.
 * Only a package-root specifier reads its exported package.json: `name`/`description` fill missing
 * locale fields, and a declared `icon` takes priority over the `<specifier>/icon` resource.
 * A subpath specifier never reads package.json; its icon comes only from `<specifier>/icon`.
 * Manifest icons remain inside their declaring directory; exported icons remain inside their
 * owning package after realpath resolution. Both accept SVG, PNG, JPEG, or WebP up to 256 KiB.
 * Icon failures retain display text without falling back.
 * Non-package specifiers are skipped without invoking the resource resolver.
 * Language files share the directory containing the resolved English resource;
 * each file is resolved through the complete plugin specifier before reading.
 * Translation maps retain an English fallback, ultimately the full module specifier
 * for titles and empty for descriptions.
 * @param specifier - configured plugin module name, including any package subpath.
 * @param parentURL - owning Loader tree's module-resolution base.
 * @param iconURL - Optional resource delivery callback; omission retains image data URLs.
 * @returns display fields and any resource diagnostic, or undefined for non-package specifiers or absent metadata.
 */
export function readPluginMeta(
  specifier: string, parentURL: string, iconURL?: (icon: PluginIcon) => string,
): PluginLocalizedMeta | undefined {
  const packageName = barePackageName(specifier)
  if (packageName === undefined) return undefined
  try {
    const englishPath = optionalResourcePath(`${specifier}/locale/en.json`, parentURL)
    const dictionaries = englishPath === undefined ? new Map<string, DisplayFields>() : dictionariesOf(englishPath, specifier, parentURL)
    const manifestPath = packageName === specifier ? optionalResourcePath(`${specifier}/package.json`, parentURL) : undefined
    const manifest = manifestPath === undefined ? undefined : readObject(manifestPath)
    return metadataOf(specifier, packageName, parentURL, manifestPath, manifest, dictionaries, iconURL)
  } catch (error) {
    return { error: `Plugin metadata for ${specifier}: ${String(error)}` }
  }
}

/** Read installed plugin display metadata without blocking on locale and manifest JSON reads.
 * Resource resolution and bounded icon validation use the synchronous reader's rules.
 * @param specifier Configured package module, including package subpaths.
 * @param parentURL Owning Loader tree's module-resolution base.
 * @param iconURL Optional resource delivery callback.
 * @returns The same display fields and diagnostics as {@link readPluginMeta}.
 */
export async function readPluginMetaAsync(
  specifier: string, parentURL: string, iconURL?: (icon: PluginIcon) => string,
): Promise<PluginLocalizedMeta | undefined> {
  const packageName = barePackageName(specifier)
  if (packageName === undefined) return undefined
  try {
    const englishPath = optionalResourcePath(`${specifier}/locale/en.json`, parentURL)
    const manifestPath = packageName === specifier ? optionalResourcePath(`${specifier}/package.json`, parentURL) : undefined
    const [dictionaries, manifest] = await Promise.all([
      englishPath === undefined ? new Map<string, DisplayFields>() : dictionariesOfAsync(englishPath, specifier, parentURL),
      manifestPath === undefined ? Promise.resolve(undefined) : readObjectAsync(manifestPath),
    ])
    return metadataOf(specifier, packageName, parentURL, manifestPath, manifest, dictionaries, iconURL)
  } catch (error) {
    return { error: `Plugin metadata for ${specifier}: ${String(error)}` }
  }
}
