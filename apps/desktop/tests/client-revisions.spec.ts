/** Packaged cache identities cover independent Client builders without startup hashing or extra files. */
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { expect, it, onTestFinished } from 'vitest'
import { CLIENT_ARTIFACT_REVISION_PREFIX, readClientArtifactRevision } from '../../../packages/client/modules/src/artifact-revision.ts'
import { prepareClientRevisions } from '../scripts/prepare-client-revisions.ts'

function fixture(): string {
  const root = mkdtempSync(join(tmpdir(), 'dsh-client-revisions-'))
  onTestFinished(() => { rmSync(root, { recursive: true, force: true }) })
  return root
}

function clientPackage(root: string, name: string, client: string | { default: string } = './lib/client.js'): string {
  const directory = join(root, 'node_modules', name)
  mkdirSync(join(directory, 'lib'), { recursive: true })
  writeFileSync(join(directory, 'package.json'), JSON.stringify({
    name, version: '1.0.0', exports: { './client': client }, dsh: { client: { platform: 'web' } },
  }))
  const path = join(directory, 'lib/client.js')
  writeFileSync(path, 'module.exports = {}\n//# sourceMappingURL=client.js.map\n')
  writeFileSync(`${path}.map`, '{"version":3,"sources":[],"names":[],"mappings":""}\n')
  return path
}

it('stamps independently built and conditional browser Clients without adding files, and is idempotent', async () => {
  const root = fixture()
  const paths = [clientPackage(root, '@fixture/official'), clientPackage(root, 'independent', { default: './lib/client.js' })]
  const template = join(dirname(dirname(paths[1]!)), 'templates/example')
  mkdirSync(template, { recursive: true })
  writeFileSync(join(template, 'package.json'), JSON.stringify({ name: 'example', exports: { './client': './client.js' }, dsh: { client: { platform: 'web' } } }))
  writeFileSync(join(template, 'client.js'), 'module.exports = {}\n')
  const files = readdirSync(join(root, 'node_modules'), { recursive: true }).sort()
  await prepareClientRevisions(root, ['@fixture/official', 'independent'])
  const first = paths.map(path => readFileSync(path, 'utf8'))
  for (const source of first) {
    expect(readClientArtifactRevision(Buffer.from(source))).toMatch(/^[a-f\d]{12}$/u)
    expect(source).toMatch(/\/\/# dsh-client-artifact=[a-f\d]{12}\n\/\/# sourceMappingURL=client.js.map\n$/u)
  }
  await prepareClientRevisions(root, ['@fixture/official', 'independent'])
  expect(paths.map(path => readFileSync(path, 'utf8'))).toEqual(first)
  expect(readFileSync(join(template, 'client.js'), 'utf8')).toBe('module.exports = {}\n')
  expect(readdirSync(join(root, 'node_modules'), { recursive: true }).sort()).toEqual(files)
})

it('changes the entry revision for chunk-only and map-only changes', async () => {
  const root = fixture()
  const path = clientPackage(root, 'split-client')
  const chunk = join(dirname(path), 'client.Page.js')
  writeFileSync(chunk, 'module.exports = { value: 1 }\n')
  await prepareClientRevisions(root, ['split-client'])
  const revision = (): string | undefined => readClientArtifactRevision(readFileSync(path))
  const first = revision()
  writeFileSync(chunk, 'module.exports = { value: 2 }\n')
  await prepareClientRevisions(root, ['split-client'])
  const second = revision()
  expect(second).not.toBe(first)
  writeFileSync(`${path}.map`, '{"version":3,"sources":["source.ts"],"names":[],"mappings":""}\n')
  await prepareClientRevisions(root, ['split-client'])
  expect(revision()).not.toBe(second)
  expect(readFileSync(path, 'utf8').replace(new RegExp(`\\n${CLIENT_ARTIFACT_REVISION_PREFIX}[^\\n]+`, 'u'), ''))
    .toBe('module.exports = {}\n//# sourceMappingURL=client.js.map\n')
})

it('leaves packages without a browser Client declaration unchanged', async () => {
  const root = fixture()
  const path = clientPackage(root, 'library')
  writeFileSync(join(dirname(dirname(path)), 'package.json'), JSON.stringify({ name: 'library', version: '1.0.0' }))
  const before = readFileSync(path, 'utf8')
  await prepareClientRevisions(root, ['library'])
  expect(readFileSync(path, 'utf8')).toBe(before)
})

it('refuses a Client export outside its package before writing it', async () => {
  const root = fixture()
  clientPackage(root, 'escaped-client', '../outside.js')
  const outside = join(root, 'node_modules/outside.js')
  writeFileSync(outside, 'module.exports = {}\n')
  await expect(prepareClientRevisions(root, ['escaped-client'])).rejects.toThrow('Client export leaves its package')
  expect(readFileSync(outside, 'utf8')).toBe('module.exports = {}\n')
})
