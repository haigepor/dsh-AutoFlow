/** Real workflows preserve account ownership and learning intent after external gallery parsing. */
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { z } from 'zod'
import { serviceFixture } from './helpers/service-fixture.ts'
import { UnsplashApi } from '../src/media/unsplash.ts'
import { resolveConfig } from '../src/host/config.ts'
import { dataOf, specOf } from '../src/host/runtime.ts'

const accounts = resolveConfig({ source: { unsplash: { accounts: ['a', 'b'].map(id => ({ id, label: `Account ${id}`, credentialRef: `COOKIE_${id}`, userId: `user-${id}`, username: `owner-${id}`, name: id })) } } }).source.unsplash

test('accounts list their own private folders, reject mismatched sessions and deny Agent enumeration', async () => {
  let wrong = false
  const f = await serviceFixture(undefined, {}, { galleryApi: async (_config, id) => new UnsplashApi({ request: async path => path === '/me' ? { id: wrong ? 'other-user' : `user-${id}`, username: `owner-${id}`, name: id, total_collections: 1 } : [{ id: `folder-${id}`, title: `Private ${id}`, private: true, total_photos: 3, share_key: 'not-for-client' }] }) }, { unsplash: accounts })
  await f.service.initialize()
  try {
    const a = z.object({ items: z.array(z.object({ id: z.string(), private: z.boolean() })) }).parse(await f.action('gallery-collections', { accountId: 'a' }))
    const b = z.object({ items: z.array(z.object({ id: z.string(), private: z.boolean() })) }).parse(await f.action('gallery-collections', { accountId: 'b' }))
    assert.equal(a.items[0]?.id, 'folder-a'); assert.equal(b.items[0]?.id, 'folder-b'); assert.equal(a.items[0]?.private, true)
    assert.equal(JSON.stringify(a).includes('not-for-client'), false)
    wrong = true
    await assert.rejects(f.action('gallery-collections', { accountId: 'a' }), { code: 'owner-denied' })
    await assert.rejects(f.service.action({ operation: 'gallery-collections', args: { accountId: 'a' } }, { kind: 'agent', id: 'agent', profileId: f.profileId, sessionId: 'other' }, new AbortController().signal), { code: 'owner-denied' })
  } finally { await f.cleanup() }
})
