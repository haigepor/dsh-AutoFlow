/** Per-import quota accounting uses real private files and instance-owned writer serialization. */
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, readFile, readdir, rm, unlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import sharp from 'sharp'
import { AssetFiles } from '../src/media/assets.ts'
import { MediaError } from '../src/media/errors.ts'

const limits = { maxFileBytes: 1024 * 1024, maxPixels: 1000000, maxDimension: 1000, previewMaxDimension: 32, maxStorageBytes: 8 * 1024 * 1024 }
const hasCode = (code: string) => (error: unknown) => error instanceof MediaError && error.code === code
const imageBytes = (background = 'red') => sharp({ create: { width: 80, height: 40, channels: 3, background } }).jpeg().withMetadata({ orientation: 6 }).toBuffer()

async function fixture() {
  const root = await mkdtemp(join(tmpdir(), 'visual-media-batch-'))
  return { root, files: new AssetFiles(root, { ...limits }), cleanup: () => rm(root, { recursive: true, force: true }) }
}

test('an import scans storage once for three new digests and still verifies existing bytes', async t => {
  const f = await fixture()
  t.after(f.cleanup)
  // The root call counts complete traversals; recursive shard visits are part of that same scan.
  const scans = t.mock.method(Object.getPrototypeOf(f.files), 'storedBytes')
  const rootScans = () => scans.mock.calls.filter((call: { arguments: readonly unknown[] }) => call.arguments[0] === f.root).length
  const input = await imageBytes(), imported = await f.files.importBytes(input)
  assert.equal(new Set([imported.originalBlob.digest, imported.normalized.blob.digest, imported.preview.blob.digest]).size, 3)
  assert.equal(rootScans(), 1)
  assert.deepEqual(await f.files.importBytes(input), imported)
  assert.equal(rootScans(), 1, 'Verified duplicate blobs consume no new capacity')
  await writeFile(join(f.root, imported.normalized.blob.storageRef), Buffer.alloc(imported.normalized.blob.byteLength))
  await assert.rejects(f.files.importBytes(input), hasCode('reference-unavailable'))
  assert.equal(rootScans(), 1)
})

test('quota includes earlier blobs in a batch and rescans after failures and external file changes', async t => {
  const f = await fixture()
  t.after(f.cleanup)
  const input = await imageBytes(), imported = await f.files.importBytes(input)
  const refs = [imported.originalBlob, imported.normalized.blob, imported.preview.blob]
  const total = refs.reduce((sum, blob) => sum + blob.byteLength, 0)
  for (const blob of refs) await unlink(join(f.root, blob.storageRef))
  f.files.limits.maxStorageBytes = total - 1
  await assert.rejects(f.files.importBytes(input), hasCode('budget-exhausted'))
  assert.deepEqual((await f.files.storageFiles()).map(file => file.ref).sort(), refs.slice(0, 2).map(blob => blob.storageRef).sort())
  assert.equal((await readdir(f.root)).some(name => name.startsWith('.tmp-')), false)
  f.files.limits.maxStorageBytes = total
  const external = join(f.root, 'externally-added')
  await writeFile(external, Buffer.alloc(imported.preview.blob.byteLength))
  await assert.rejects(f.files.importBytes(input), hasCode('budget-exhausted'))
  await unlink(external)
  assert.deepEqual(await f.files.importBytes(input), imported)
  assert.deepEqual(await f.files.read(imported.originalBlob), input)
  assert.equal((await f.files.storageFiles()).reduce((sum, file) => sum + file.bytes, 0), total)
  await f.files.importBytes(input)
})

test('a repeated digest within one import is charged once at the exact quota', async t => {
  const f = await fixture()
  t.after(f.cleanup)
  const input = await sharp({ create: { width: 20, height: 20, channels: 3, background: 'blue' } }).png().toBuffer()
  const imported = await f.files.importBytes(input)
  assert.equal(imported.originalBlob.digest, imported.normalized.blob.digest)
  const total = imported.originalBlob.byteLength + imported.preview.blob.byteLength
  for (const file of await f.files.storageFiles()) await unlink(join(f.root, file.ref))
  f.files.limits.maxStorageBytes = total
  assert.deepEqual(await f.files.importBytes(input), imported)
  assert.equal((await f.files.storageFiles()).reduce((sum, file) => sum + file.bytes, 0), total)
})

test('overlapping imports serialize quota accounting without retaining a failed batch reservation', async t => {
  const f = await fixture()
  const ready = Promise.withResolvers<void>(), release = Promise.withResolvers<void>()
  const originalRead = f.files.read.bind(f.files)
  let settled: Promise<unknown> | undefined
  t.after(async () => { release.resolve(); await settled; f.files.read = originalRead; await f.cleanup() })
  const input = await imageBytes(), other = await imageBytes('blue'), imported = await f.files.importBytes(input)
  f.files.limits.maxStorageBytes = (await f.files.storageFiles()).reduce((sum, file) => sum + file.bytes, 0)
  await unlink(join(f.root, imported.normalized.blob.storageRef))
  await unlink(join(f.root, imported.preview.blob.storageRef))
  let blocked = false
  f.files.read = async (blob, signal) => {
    if (!blocked) { blocked = true; ready.resolve(); await release.promise }
    return originalRead(blob, signal)
  }
  const first = f.files.importBytes(input)
  settled = Promise.allSettled([first])
  await ready.promise
  const later = Promise.allSettled([f.files.importBytes(input), f.files.importBytes(other)])
  settled = Promise.allSettled([first, later])
  release.resolve()
  const [, results] = await Promise.all([first, later])
  assert.equal(results.filter(result => result.status === 'fulfilled').length, 1)
  assert(results[1]?.status === 'rejected' && hasCode('budget-exhausted')(results[1].reason))
  assert.equal((await f.files.storageFiles()).reduce((sum, file) => sum + file.bytes, 0), f.files.limits.maxStorageBytes)
  assert.deepEqual(await f.files.importBytes(input), imported)
})

test('directory activation waits for all three blob writes and later imports account against the new root', async t => {
  const f = await fixture()
  const ready = Promise.withResolvers<void>(), release = Promise.withResolvers<void>()
  const originalRead = f.files.read.bind(f.files)
  let settled: Promise<unknown> | undefined
  t.after(async () => { release.resolve(); await settled; f.files.read = originalRead; await f.cleanup() })
  const input = await imageBytes()
  let reads = 0
  f.files.read = async (blob, signal) => {
    reads++
    if (reads === 1) { ready.resolve(); await release.promise }
    return originalRead(blob, signal)
  }
  await f.files.importBytes(input)
  const pending = f.files.importBytes(input)
  settled = Promise.allSettled([pending])
  await ready.promise
  const destination = join(f.root, 'selected')
  await mkdir(destination)
  let activated = false
  const activation = f.files.activateStorageDirectory(destination, async () => {
    assert.equal(reads, 3, 'The active root cannot change between the three digest verifications')
    activated = true
  })
  settled = Promise.allSettled([pending, activation])
  assert.equal(activated, false)
  release.resolve()
  const [imported] = await Promise.all([pending, activation])
  assert.equal(activated, true)
  assert.equal(f.files.root, destination)
  const saved = await f.files.importBytes(input)
  assert.deepEqual(saved, imported)
  for (const blob of [saved.originalBlob, saved.normalized.blob, saved.preview.blob]) assert.deepEqual(await readFile(join(destination, blob.storageRef)), await f.files.read(blob))
})

test('cancellation inside a batch retains completed blobs and permits a later independent import', async t => {
  const f = await fixture()
  t.after(f.cleanup)
  const input = await imageBytes(), imported = await f.files.importBytes(input)
  await unlink(join(f.root, imported.originalBlob.storageRef))
  await unlink(join(f.root, imported.preview.blob.storageRef))
  const controller = new AbortController(), originalRead = f.files.read.bind(f.files)
  f.files.read = async (blob, signal) => {
    const bytes = await originalRead(blob, signal)
    if (blob.digest === imported.normalized.blob.digest) controller.abort()
    return bytes
  }
  t.after(() => { f.files.read = originalRead })
  await assert.rejects(f.files.importBytes(input, undefined, controller.signal), hasCode('cancelled'))
  assert.deepEqual((await f.files.storageFiles()).map(file => file.ref).sort(), [imported.originalBlob.storageRef, imported.normalized.blob.storageRef].sort())
  assert.equal((await readdir(f.root)).some(name => name.startsWith('.tmp-')), false)
  assert.deepEqual(await originalRead(imported.originalBlob), input)
  f.files.read = originalRead
  assert.deepEqual(await f.files.importBytes(input), imported)
})
