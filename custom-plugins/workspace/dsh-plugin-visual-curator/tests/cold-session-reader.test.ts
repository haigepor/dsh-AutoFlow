/** Persisted Session metadata authorizes historical reads without restoring live agents. */
import assert from 'node:assert/strict'
import test from 'node:test'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { Context } from '@deepseek-ai/cordis'
import SessionStore from '@deepseek-ai/dsh-session-store'
import { type SessionId, SessionSeq, SESSION_FORMAT_VERSION } from '@deepseek-ai/dsh-session'
import * as JsonlSessionPersistence from '@deepseek-ai/dsh-session-persistence-jsonl'
import { z } from 'zod'
import { serviceFixture } from './helpers/service-fixture.ts'
import { importedRecords } from '../src/host/imports.ts'
import type { Limits } from '../src/host/config.ts'
import { brandString } from '@deepseek-ai/dsh-brand'

const ownSession = brandString<SessionId>('persisted-owner'), otherSession = brandString<SessionId>('persisted-other')
const grantSchema = z.object({ sessionToken: z.string(), expiresAt: z.number() })

async function coldFixture(limits: Partial<Limits> = {}) {
  const f = await serviceFixture(undefined, limits)
  const root = join(f.root, 'sessions')
  const writer = new Context()
  try {
    await writer.plugin(JsonlSessionPersistence, { root, compression: 'none' })
    for (const id of [ownSession, otherSession]) {
      const handle = await writer.sessionPersistence.create({ version: SESSION_FORMAT_VERSION, id, createdAt: Date.now(), isSeeded: false })
      try { await handle.append([{ type: 'turn/start', seq: SessionSeq(0), time: Date.now(), data: { turn: 1 } }]) }
      finally { await handle.close() }
    }
  } finally { await writer.fiber.dispose() }
  const reader = new Context()
  await reader.plugin(JsonlSessionPersistence, { root, compression: 'none' })
  const sessions = new SessionStore(reader)
  f.host.get = reader.get.bind(reader); f.host.sessions = sessions
  await f.service.initialize()
  return { ...f, reader, sessions, cleanup: async () => { await reader.fiber.dispose(); await f.cleanup() } }
}

async function seedPrivatePixels(f: Awaited<ReturnType<typeof coldFixture>>, sessionId: SessionId) {
  const actor = { kind: 'agent' as const, id: 'fixture-agent', profileId: f.profileId, sessionId }
  const imported = importedRecords(f.profileId, actor, await f.files.importBytes(f.http.image, 'image/png'), { kind: 'provider', providerId: 'fixture', accountIdentity: 'fixture', providerAssetId: sessionId, description: 'Saved pixels', obtainedAt: '2026-10-30T00:00:00.000Z' })
  await f.repository.commit({ aggregateId: `pixels:${sessionId}`, expectedRevision: 0, operationId: `seed:${sessionId}`, request: {}, records: imported.records, state: {} })
  return (sessionToken: string) => new Request(`https://owner.example/api/visual-curator/resource?imageVersionId=${imported.image.id}&sessionToken=${sessionToken}`)
}

test('cold persisted Sessions authorize only their own saved pixels without restoring a live Session', async () => {
  const f = await coldFixture()
  try {
    const ownPixels = await seedPrivatePixels(f, ownSession)
    const foreignPixels = await seedPrivatePixels(f, otherSession)
    const { sessionToken } = grantSchema.parse(await f.action('session-open', { sessionId: ownSession }))
    const response = await f.service.resource(ownPixels(sessionToken))
    assert.equal(response.status, 200)
    assert.ok((await response.arrayBuffer()).byteLength > 0)
    assert.equal((await f.service.resource(foreignPixels(sessionToken))).status, 403)
    await assert.rejects(f.action('session-open', { sessionId: 'missing-session' }), { code: 'owner-denied' })
    assert.equal(f.sessions.get(ownSession), undefined)
    assert.equal(f.jobs.hooks.length, 0)
  } finally { await f.cleanup() }
})

test('an expired cold Session grant cannot read saved pixels', async t => {
  const f = await coldFixture({ sessionGrantTtlMs: 2 })
  try {
    const ownPixels = await seedPrivatePixels(f, ownSession)
    let now = Date.now()
    t.mock.method(Date, 'now', () => now)
    const { sessionToken, expiresAt } = grantSchema.parse(await f.action('session-open', { sessionId: ownSession }))
    now = expiresAt + 1
    assert.equal((await f.service.resource(ownPixels(sessionToken))).status, 403)
  } finally { await f.cleanup() }
})

test('a failed persistence lookup cannot grant access to historical pixels', async () => {
  const f = await coldFixture()
  try {
    const ownPixels = await seedPrivatePixels(f, ownSession)
    const { sessionToken } = grantSchema.parse(await f.action('session-open', { sessionId: ownSession }))
    const failure = new Error('Injected Session metadata read failure')
    f.reader.sessionPersistence.stat = async () => { throw failure }
    await assert.rejects(f.action('session-open', { sessionId: ownSession }), error => error === failure)
    assert.equal((await f.service.resource(ownPixels(sessionToken))).status, 500)
  } finally { await f.cleanup() }
})
