/** Browser factories retain validation without bundling unused Zod locales. */
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { buildClient } from '../../../build-client.mjs'

const root = fileURLToPath(new URL('../', import.meta.url))

test('shipping client factories stay within their independently loaded byte budgets', async t => {
  const output = await mkdtemp(join(tmpdir(), 'visual-curator-client-'))
  t.after(() => rm(output, { recursive: true, force: true }))
  await buildClient({ root, output })
  // Budgets include headroom above 0.96/1.21 MB; retaining all Zod locales exceeds both.
  for (const [filename, budget] of [['client.js', 1_100_000], ['client.workbench.js', 1_350_000]]) {
    const bytes = await readFile(join(output, filename))
    assert.ok(bytes.length <= budget, `${filename}: ${bytes.length} bytes exceeds ${budget}`)
  }
  const entry = await readFile(join(output, 'client.js'), 'utf8')
  assert.match(entry, /require\.async\("\.\/client\.workbench\.js"\)/)
})
