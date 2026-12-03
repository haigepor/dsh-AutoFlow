/** Remote collection references retain links without a download admission. */
import test from 'node:test'
import assert from 'node:assert/strict'
import { z } from 'zod'
import { serviceFixture } from './helpers/service-fixture.ts'
import { UnsplashApi } from '../src/media/unsplash.ts'
import { resolveConfig } from '../src/host/config.ts'
import { readFile, readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { remoteReferenceBlob } from '../src/media/remote-reference.ts'
import { dataOf } from '../src/host/runtime.ts'

const unsplash = resolveConfig({ source: { unsplash: { accounts: [{ id: 'a', label: 'A', credentialRef: 'COOKIE_A', userId: 'user-a', username: 'owner-a', name: 'A' }] } } }).source.unsplash

test('remote references reject unapproved origins and signed or credential-bearing URLs', () => {
  for (const url of ['http://images.unsplash.com/a', 'https://127.0.0.1/a', 'https://images.unsplash.com.evil.test/a', 'https://user:password@images.unsplash.com/a', 'https://images.unsplash.com/a?token=secret', 'invalid']) assert.throws(() => remoteReferenceBlob({ providerId: 'unsplash', photoId: 'park', accountId: 'a', url, thumbnailUrl: 'https://images.unsplash.com/a' }))
})
