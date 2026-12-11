/** The published workbench stays dormant until the module loader requests its separate factory. */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, readFile, writeFile, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import vm from 'node:vm'
import { createRequire } from 'node:module'
import { buildClient } from '../../build-client.mjs'

test('the entry delegates first workbench use to its package-local chunk and shares application modules', async t => {
  const prefix = join(tmpdir(), 'dsh-client-chunk-')
  const root = await mkdtemp(prefix)
  t.after(async () => {
    assert.ok(resolve(root).startsWith(resolve(prefix)))
    await rm(root, { recursive: true, force: true })
  })
  const require = createRequire(new URL('../../workspace/dsh-plugin-visual-curator/package.json', import.meta.url))
  await mkdir(join(root, 'src/client'), { recursive: true })
  await mkdir(join(root, 'node_modules'), { recursive: true })
  // The fixture's manifest resolves the real compiler installed for the independent plugin.
  await writeFile(join(root, 'package.json'), JSON.stringify({ name: 'fixture-client', type: 'module' }), 'utf8')
  const { symlink } = await import('node:fs/promises')
  await symlink(resolve(require.resolve('esbuild'), '../..'), join(root, 'node_modules/esbuild'), process.platform === 'win32' ? 'junction' : 'dir')
  await writeFile(join(root, 'src/client/index.ts'), 'export async function open() { return (await import("./lazy-workbench.tsx")).value }\n', 'utf8')
  await writeFile(join(root, 'src/client/lazy-workbench.tsx'), 'import * as React from "react"; globalThis.loaded = (globalThis.loaded || 0) + 1; export const value = React; export const whitespace = " \\n\\t\\r";\n', 'utf8')
  const output = join(root, 'package')
  await buildClient({ root, output })
  assert.ok((await stat(join(output, 'client.js'))).mtimeMs >= (await stat(join(output, 'client.workbench.js'))).mtimeMs)
  const registrations = []
  const context = vm.createContext({ window: { __ModuleLoader__: { load: value => registrations.push(value) } } })
  const entryCode = await readFile(join(output, 'client.js'), 'utf8')
  const chunkCode = await readFile(join(output, 'client.workbench.js'), 'utf8')
  assert.doesNotMatch(entryCode, /[ \t]+$/m)
  assert.doesNotMatch(chunkCode, /[ \t]+$/m)
  vm.runInContext(entryCode, context)
  assert.equal(registrations.length, 1)
  assert.equal(registrations[0].id, 'fixture-client')
  assert.equal(context.loaded, undefined)
  const shared = { useState: () => 'shared' }
  const requests = []
  const applicationRequire = Object.assign(id => {
    assert.equal(id, 'react')
    return shared
  }, { async: async name => {
    requests.push(name)
    vm.runInContext(await readFile(join(output, name), 'utf8'), context)
    const registration = registrations[1]
    assert.equal(registration.id, 'fixture-client')
    assert.equal(registration.chunk, 'client.workbench.js')
    const workbench = registration.factory(applicationRequire)
    assert.equal(workbench.whitespace, ' \n\t\r')
    return workbench
  } })
  const entry = registrations[0].factory(applicationRequire)
  assert.equal(context.loaded, undefined)
  const value = await entry.open()
  assert.deepEqual(requests, ['./client.workbench.js'])
  assert.equal(context.loaded, 1)
  assert.equal(value.useState, shared.useState)
})
