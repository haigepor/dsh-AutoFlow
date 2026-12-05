/** Stamp stable browser-script revisions before ASAR replaces file timestamps with process-local values. */
import { createHash } from 'node:crypto'
import { readFile, readdir, writeFile } from 'node:fs/promises'
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { CLIENT_ARTIFACT_REVISION_PREFIX, readClientArtifactRevision } from '../../../packages/client/modules/src/artifact-revision.ts'
import { CLIENT_CHUNK_FILE } from '../../../packages/client/modules/src/chunks.ts'
import { clientExportOf, parseDshClient } from '../../../packages/client/modules/src/client/manifest.ts'

/**
 * Give every bundled browser Client a content revision covering its entry, chunks, and maps.
 * @param root - Materialized Desktop dependency tree, before runtime inventory and archive creation.
 * @param packageNames - Release-owned runtime packages, excluding embedded examples and templates.
 * @returns Resolves after entries carry stable revision comments; repeated preparation preserves the same bytes.
 */
export async function prepareClientRevisions(root: string, packageNames: readonly string[]): Promise<void> {
  for (const packageName of packageNames) {
    const packageRoot = join(root, 'node_modules', packageName)
    const pkg = JSON.parse(await readFile(join(packageRoot, 'package.json'), 'utf8')) as {
      name: string
      exports?: unknown
      dsh?: { client?: unknown }
    }
    if (parseDshClient(pkg.name, pkg.dsh?.client)?.platform !== 'web') continue
    const client = clientExportOf(pkg.name, pkg.exports)
    if (client === undefined) throw new Error(`desktop runtime: ${pkg.name} declares dsh.client without a Client export`)
    const clientPath = resolve(packageRoot, client)
    const fromPackage = relative(packageRoot, clientPath)
    if (isAbsolute(fromPackage) || fromPackage === '..' || fromPackage.startsWith(`..${sep}`)) {
      throw new Error(`desktop runtime: ${pkg.name} Client export leaves its package`)
    }
    const original = await readFile(clientPath)
    const previous = readClientArtifactRevision(original)
    const code = original.toString('utf8')
    const source = previous === undefined ? code : code.replace(`\n${CLIENT_ARTIFACT_REVISION_PREFIX}${previous}`, '')
    const hash = createHash('sha1')
    const directory = dirname(clientPath)
    const entryFile = basename(clientPath)
    const files = (await readdir(directory)).filter(file =>
      file === entryFile || file === `${entryFile}.map` || CLIENT_CHUNK_FILE.test(file.replace(/\.map$/u, ''))).sort()
    for (const file of files) {
      const bytes = file === entryFile ? Buffer.from(source) : await readFile(join(directory, file))
      hash.update(`${Buffer.byteLength(file)}:${file}${bytes.length}:`).update(bytes)
    }
    const revision = hash.digest('hex').slice(0, 12)
    const map = /\n\/\/# sourceMappingURL=\S+\s*$/u.exec(source)
    const offset = map?.index ?? (source.endsWith('\n') ? source.length - 1 : source.length)
    await writeFile(clientPath, `${source.slice(0, offset)}\n${CLIENT_ARTIFACT_REVISION_PREFIX}${revision}${source.slice(offset)}`, 'utf8')
  }
}
