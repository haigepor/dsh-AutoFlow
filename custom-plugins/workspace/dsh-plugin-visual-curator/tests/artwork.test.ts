/** Deferred artwork preserves the shipped pixels and supports browser cache revalidation. */
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { CURATOR_ARTWORK_FILES, createCuratorArtwork } from '../src/host/artwork.ts'

for (const file of CURATOR_ARTWORK_FILES) {
  test(`${file} serves packaged bytes with conditional caching`, async () => {
    const fetch = createCuratorArtwork(file), url = `https://fixture.invalid/api/visual-curator/artwork/${file}`
    const response = await fetch(new Request(url)), expected = await readFile(new URL(`../assets/${file}`, import.meta.url))
    assert.equal(response.headers.get('content-type'), 'image/webp')
    assert.equal(response.headers.get('cache-control'), 'public, max-age=86400')
    assert.deepEqual(Buffer.from(await response.arrayBuffer()), expected)
    const head = await fetch(new Request(url, { method: 'HEAD' }))
    assert.equal(head.headers.get('content-length'), String(expected.length))
    assert.equal((await head.arrayBuffer()).byteLength, 0)
    const etag = head.headers.get('etag')
    assert.ok(etag)
    const cached = await fetch(new Request(url, { headers: { 'if-none-match': etag } }))
    assert.equal(cached.status, 304)
    assert.equal((await cached.arrayBuffer()).byteLength, 0)
  })
}
