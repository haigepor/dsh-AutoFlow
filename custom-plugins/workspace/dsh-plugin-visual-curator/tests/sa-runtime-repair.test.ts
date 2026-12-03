/** Saved image resources and crop representations keep their own lifetime and admission rules. */
import assert from 'node:assert/strict'
import test from 'node:test'
import { mkdtemp, rm } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { tmpdir } from 'node:os'
import sharp from 'sharp'
import { AssetFiles } from '../src/media/assets.ts'
import { MediaError } from '../src/media/errors.ts'

test('rendered PNG admission preserves pixels without raising the external import limit', async () => {
  const root = await mkdtemp(join(tmpdir(), 'vc-rendered-admission-'))
  try {
    const png = await sharp({ create: { width: 40, height: 30, channels: 3, background: 'red' } }).png().toBuffer()
    const files = new AssetFiles(root, { maxFileBytes: png.length - 1, maxPixels: 100000, maxDimension: 1000, previewMaxDimension: 32, maxStorageBytes: 1024 * 1024 })
    await assert.rejects(files.importBytes(png, 'image/png'), error => error instanceof MediaError && error.code === 'invalid-input')
    const rendered = await files.importBytes(png, 'image/png', undefined, 'rendered')
    assert.deepEqual(await files.read(rendered.originalBlob), png)
    assert.equal(rendered.normalized.width, 40)
    assert.equal(rendered.normalized.height, 30)
    assert.equal(files.limits.maxFileBytes, png.length - 1)
  } finally {
    assert.equal(dirname(root), tmpdir())
    await rm(root, { recursive: true, force: true })
  }
})
