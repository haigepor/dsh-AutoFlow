import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it, onTestFinished, vi } from 'vitest'
import { JsonStorageBackend } from '../src/index.ts'

const interference = vi.hoisted(() => ({ remaining: 0, attempts: 0 }))
vi.mock('node:fs/promises', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs/promises')>()
  return { ...actual, async rename(...args: Parameters<typeof actual.rename>) {
    interference.attempts++
    if (interference.remaining > 0) {
      interference.remaining--
      throw Object.assign(new Error('Windows replacement is temporarily occupied'), { code: 'EPERM' })
    }
    return actual.rename(...args)
  } }
})

afterEach(() => { vi.restoreAllMocks(); interference.remaining = 0; interference.attempts = 0 })

it('commits a per-record manifest after transient Windows replacement interference', async () => {
  vi.spyOn(process, 'platform', 'get').mockReturnValue('win32')
  const root = await mkdtemp(join(tmpdir(), 'storage-json-replace-'))
  const backend = new JsonStorageBackend(root)
  onTestFinished(async () => { await backend.close(); await rm(root, { recursive: true, force: true }) })
  const unit = await backend.kv.open({ name: 'curator', version: 1, tables: ['manifests'], hasGlobal: false, layout: 'per-record' })
  await unit.putRecord('manifests', 'run', { revision: 1 })
  interference.attempts = 0
  interference.remaining = 2
  await unit.putRecord('manifests', 'run', { revision: 2 })
  expect(interference.attempts).toBe(3)
  expect((await unit.loadAll()).tables['manifests']).toEqual({ run: { revision: 2 } })
  expect(JSON.parse(await readFile(join(root, 'curator', 'manifests', 'run.json'), 'utf8'))).toMatchObject({ record: { revision: 2 } })
})

it('preserves the acknowledged manifest when Windows replacement remains denied', async () => {
  vi.spyOn(process, 'platform', 'get').mockReturnValue('win32')
  const root = await mkdtemp(join(tmpdir(), 'storage-json-replace-'))
  const backend = new JsonStorageBackend(root)
  onTestFinished(async () => { await backend.close(); await rm(root, { recursive: true, force: true }) })
  const unit = await backend.kv.open({ name: 'curator', version: 1, tables: ['manifests'], hasGlobal: false, layout: 'per-record' })
  await unit.putRecord('manifests', 'run', { revision: 1 })
  interference.attempts = 0
  interference.remaining = 9
  await expect(unit.putRecord('manifests', 'run', { revision: 2 })).rejects.toMatchObject({ code: 'EPERM' })
  expect(interference.attempts).toBe(9)
  expect((await unit.loadAll()).tables['manifests']).toEqual({ run: { revision: 1 } })
  expect((await readdir(join(root, 'curator', 'manifests'))).filter(name => name.endsWith('.tmp'))).toEqual([])
})
