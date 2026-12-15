/** A running AFP preset can retain its workflow while the desktop loads a replacement package. */
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import test from 'node:test'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { packLocalPlugin } from '../local-package.mjs'

test('a local AFP install starts its own Host graph while the previous Agent is still loaded', async t => {
  const repositoryRoot = fileURLToPath(new URL('../../../', import.meta.url))
  const packageRoot = join(repositoryRoot, 'custom-plugins/workspace/dsh-plugin-afp')
  const manifest = JSON.parse(await readFile(join(packageRoot, 'package.json'), 'utf8'))
  const home = await mkdtemp(join(tmpdir(), 'afp-upgrade-'))
  t.after(() => rm(home, { recursive: true, force: true }))
  const { archive, version } = await packLocalPlugin({
    repositoryRoot, packageRoot, manifest, outputRoot: home, sourceCommit: 'a'.repeat(40), sourceDirty: true,
  })
  const unpack = () => execFileSync('tar', ['-xf', archive, '-C', home])
  const root = join(home, 'package')
  const load = path => import(pathToFileURL(resolve(root, path)))
  unpack()
  // The previous Agent shares the original source paths but predates this named export.
  const workflow = join(root, 'src/host/afp-refresh-workflow.js')
  const source = await readFile(workflow, 'utf8')
  await writeFile(workflow, source.replace('export function collectionFingerprint', 'function collectionFingerprint'))
  const previous = await load(manifest.exports['./agent'])
  assert.equal((await load(workflow)).collectionFingerprint, undefined)
  unpack()
  const packed = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'))
  const main = await load(packed.exports['.'])
  assert.notEqual(await load(packed.exports['./agent']), previous)
  for (const key of ['./execute', './skill']) assert.equal(typeof (await load(packed.exports[key])).apply, 'function')
  const config = await load(packed.exports['./config-schema'])
  assert.equal(config.resolveConfig({}).maxConcurrentRefreshRuns, 3)
  let service
  main.apply({
    provide(name, value) { if (name === 'afp') service = value },
    profileContext: { home, dir: join(home, 'profile') },
    credentials: { describe: async () => ({ configured: false }) },
    effect() {}, inject() {},
  })
  try {
    const status = await service.pageAction({ operation: 'status' }, new AbortController().signal)
    assert.equal(status.runtime.version, version)
  } finally {
    await service.dispose()
  }
})
