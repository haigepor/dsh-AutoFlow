/** Provider readiness belongs to Curator operations rather than the whole Host. */
import assert from 'node:assert/strict'
import test from 'node:test'
import { Context } from '@deepseek-ai/cordis'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { SessionId } from '@deepseek-ai/dsh-session'
import { CuratorDomain } from '../src/domain/curator.ts'
import { contentDigest } from '../src/domain/repository.ts'
import { CuratorService } from '../src/host/service.ts'
import { mountCurator } from '../src/host/plugin.ts'
import { RunEngine, type ExecutionSpec } from '../src/host/runtime.ts'
import { ReferenceOrganization } from '../src/host/reference-organization.ts'
import { serviceFixture } from './helpers/service-fixture.ts'

test('operations wait for recovery and retain their original entry points', async t => {
  const fixture = await serviceFixture(), entered = Promise.withResolvers<void>(), release = Promise.withResolvers<void>()
  const service = new CuratorService(fixture.host, fixture.service.config, {
    openDomain: async () => { entered.resolve(); await release.promise; return new CuratorDomain(fixture.profileId, fixture.repository) },
    providers: fixture.providers,
  })
  t.after(async () => { release.resolve(); await service.dispose(); await fixture.cleanup() })
  const initialization = service.initialize()
  assert.equal(service.initialize(), initialization)
  const action = service.action({ operation: 'style-create', args: { operationId: 'during-recovery', name: 'Queued collection' } }, fixture.actor, new AbortController().signal)
  await entered.promise
  assert.equal(fixture.repository.list('style').length, 0)
  release.resolve()
  await initialization
  await action
  assert.deepEqual(fixture.repository.list('style').map(style => style.name), ['Queued collection'])
})

test('cancelling one readiness wait does not cancel provider recovery', async t => {
  const fixture = await serviceFixture(), release = Promise.withResolvers<void>()
  const service = new CuratorService(fixture.host, fixture.service.config, {
    openDomain: async () => { await release.promise; return new CuratorDomain(fixture.profileId, fixture.repository) },
    providers: fixture.providers,
  })
  t.after(async () => { release.resolve(); await service.dispose(); await fixture.cleanup() })
  const initialization = service.initialize(), caller = new AbortController()
  const action = service.action({ operation: 'style-create', args: { operationId: 'cancelled-wait', name: 'Not admitted' } }, fixture.actor, caller.signal)
  caller.abort()
  await assert.rejects(action, { name: 'AbortError' })
  release.resolve()
  await initialization
  assert.equal(fixture.repository.list('style').length, 0)
  await service.action({ operation: 'style-create', args: { operationId: 'after-ready', name: 'Available' } }, fixture.actor, new AbortController().signal)
  assert.equal(fixture.repository.list('style')[0]?.name, 'Available')
})

test('closing during storage open drains initialization and prevents late task admission', async t => {
  const fixture = await serviceFixture(), entered = Promise.withResolvers<void>(), release = Promise.withResolvers<void>()
  const service = new CuratorService(fixture.host, fixture.service.config, {
    openDomain: async () => { entered.resolve(); await release.promise; return new CuratorDomain(fixture.profileId, fixture.repository) },
    providers: fixture.providers,
  })
  t.after(async () => { release.resolve(); await service.dispose(); await fixture.cleanup() })
  const initialization = service.initialize(), rejected = assert.rejects(initialization, { name: 'AbortError' })
  const waiting = service.action({ operation: 'config-read', args: {} }, fixture.actor, new AbortController().signal)
  const cancelled = assert.rejects(waiting, { name: 'AbortError' })
  await entered.promise
  const closing = service.dispose()
  assert.equal(service.dispose(), closing)
  await cancelled
  release.resolve()
  await Promise.all([rejected, closing])
  assert.equal(fixture.jobs.hooks.length, 0)
  await assert.rejects(fixture.repository.commit({ aggregateId: 'late', expectedRevision: 0, operationId: 'late', request: {}, records: [], state: {} }), { code: 'cancelled' })
})

test('operations receive the original initialization failure', async t => {
  const fixture = await serviceFixture(), failure = new Error('Injected storage open failure')
  const service = new CuratorService(fixture.host, fixture.service.config, { openDomain: async () => { throw failure }, providers: fixture.providers })
  t.after(async () => { await service.dispose(); await fixture.cleanup() })
  await assert.rejects(service.initialize(), error => error === failure)
  const signal = new AbortController().signal
  await assert.rejects(service.action({ operation: 'config-read', args: {} }, fixture.actor, signal), error => error === failure)
  await assert.rejects(service.action({ operation: 'style-create', args: { operationId: 'must-not-write', name: 'Unavailable collection' } }, fixture.actor, signal), error => error === failure)
  await assert.rejects(service.whenReady(signal), error => error === failure)
})

test('read-only projections are available before recovery and native registration finish', { timeout: 15_000 }, async t => {
  const fixture = await serviceFixture(), { service, repository } = fixture
  const recovering = Promise.withResolvers<void>(), finishRecovery = Promise.withResolvers<void>(), finishRegistration = Promise.withResolvers<void>()
  t.mock.method(ReferenceOrganization.prototype, 'recover', async () => { recovering.resolve(); await finishRecovery.promise })
  t.after(async () => { finishRecovery.resolve(); finishRegistration.resolve(); await fixture.cleanup() })
  const initialization = service.initialize(), signal = new AbortController().signal
  const unregister = service.registerReadiness(service.whenInitialized(signal).then(() => finishRegistration.promise))
  t.after(unregister)
  let wrote = false, stopped = false, ready = false
  const write = fixture.action('style-create', { operationId: 'after-recovery', name: 'New collection' }).then(() => { wrote = true })
  const stop = service.stopSessionTasks(brandString<SessionId>('startup-test-session')).then(() => { stopped = true })
  const complete = service.whenReady(signal).then(() => { ready = true })
  await recovering.promise
  const snapshot = await fixture.action('snapshot', { includeImages: false, includeRunSummaries: false, includeStyleSamples: false })
  assert.ok(snapshot && typeof snapshot === 'object' && 'collectionPaging' in snapshot && snapshot.collectionPaging)
  const config = await fixture.action('config-read')
  assert.ok(config && typeof config === 'object' && 'revision' in config)
  assert.equal(repository.recordIds('style').length, 0)
  assert.deepEqual([wrote, stopped, ready], [false, false, false])
  finishRecovery.resolve(); await initialization
  assert.deepEqual([wrote, stopped, ready], [false, false, false], 'even completed recovery cannot bypass a pending native registration')
  finishRegistration.resolve(); await Promise.all([write, stop, complete])
  assert.deepEqual([wrote, stopped, ready], [true, true, true])
  assert.equal(repository.list('style')[0]?.name, 'New collection')
})

test('background mounting registers entry points before storage finishes and keeps recovery controllable', { timeout: 15_000 }, async t => {
  const fixture = await serviceFixture(), context = new Context(), release = Promise.withResolvers<void>()
  let controller = false
  context.provide('jobs', { start: fixture.jobs.start, attachController: () => { controller = true; return () => { controller = false } } })
  context.provide('pluginManager', { registerAction: () => () => {} })
  const service = new CuratorService(fixture.host, fixture.service.config, {
    openDomain: async () => { await release.promise; return new CuratorDomain(fixture.profileId, fixture.repository) }, providers: fixture.providers,
  })
  t.after(async () => { release.resolve(); await context.fiber.dispose(); await fixture.cleanup() })
  await mountCurator(context, service, true)
  assert.equal(context.visualCurator, service)
  assert.equal(controller, true)
  assert.equal(fixture.jobs.hooks.length, 1)
  const action = service.action({ operation: 'style-create', args: { operationId: 'background-ready', name: 'After restoration' } }, fixture.actor, new AbortController().signal)
  assert.equal(fixture.repository.list('style').length, 0)
  release.resolve()
  await action
  assert.equal((await fixture.jobs.hooks[0]!.done).status, 'completed')
  assert.equal(fixture.repository.list('style')[0]?.name, 'After restoration')
  await context.fiber.dispose()
  assert.equal(controller, false)
})

test('cancelling background initialization drains its late storage handle', { timeout: 15_000 }, async t => {
  const fixture = await serviceFixture(), context = new Context(), release = Promise.withResolvers<void>()
  context.provide('jobs', { start: fixture.jobs.start, attachController: () => () => {} })
  context.provide('pluginManager', { registerAction: () => () => {} })
  const service = new CuratorService(fixture.host, fixture.service.config, {
    openDomain: async () => { await release.promise; return new CuratorDomain(fixture.profileId, fixture.repository) }, providers: fixture.providers,
  })
  t.after(async () => { release.resolve(); await context.fiber.dispose(); await fixture.cleanup() })
  await mountCurator(context, service, true)
  const job = fixture.jobs.hooks[0]!
  job.cancel()
  release.resolve()
  assert.equal((await job.done).status, 'killed')
  await assert.rejects(fixture.repository.commit({ aggregateId: 'late', expectedRevision: 0, operationId: 'late', request: {}, records: [], state: {} }), { code: 'cancelled' })
})

test('public readiness includes native registrations without making them wait for themselves', { timeout: 15_000 }, async t => {
  const fixture = await serviceFixture(), release = Promise.withResolvers<void>()
  t.after(async () => { release.resolve(); await fixture.cleanup() })
  const initialization = fixture.service.initialize(), signal = new AbortController().signal
  let registered = false
  const native = fixture.service.whenInitialized(signal).then(async () => { await release.promise; registered = true })
  const unregister = fixture.service.registerReadiness(native)
  t.after(unregister)
  const ready = fixture.service.whenReady(signal).then(() => { assert.equal(registered, true) })
  await initialization
  setImmediate(() => release.resolve())
  await ready
})

test('a Session stop during storage open prevents automatic recovery from admitting another attempt', { timeout: 15_000 }, async t => {
  const fixture = await serviceFixture(), entered = Promise.withResolvers<void>(), release = Promise.withResolvers<void>()
  const first = new RunEngine(fixture.repository, fixture.jobs)
  const sessionId = brandString<SessionId>('startup-cancelled-session')
  const actor = { kind: 'agent' as const, id: sessionId, sessionId, profileId: fixture.profileId }
  const input = { styleId: 'startup-collection', buildDataset: true }, fixed = { references: [] }, config = fixture.service.config
  const spec: ExecutionSpec = { kind: 'analyze', config, input, fixed, specDigest: contentDigest({ kind: 'analyze', config, input, fixed }) }
  const run = await first.create(spec, actor, async work => {
    entered.resolve()
    await new Promise<void>(resolve => work.signal.addEventListener('abort', () => resolve(), { once: true }))
    return 'target-met'
  }, 'before-restart')
  await entered.promise
  await first.dispose()
  assert.equal(first.get(run.id, actor).status, 'interrupted')
  const service = new CuratorService(fixture.host, config, {
    openDomain: async () => { await release.promise; return new CuratorDomain(fixture.profileId, fixture.repository) }, providers: fixture.providers,
  })
  t.after(async () => { release.resolve(); await service.dispose(); await fixture.cleanup() })
  const initialization = service.initialize(), stopping = service.stopSessionTasks(sessionId)
  release.resolve()
  await Promise.all([initialization, stopping])
  assert.equal(fixture.jobs.hooks.length, 1, 'Only the attempt from before restart may have been admitted')
  assert.equal(fixture.repository.get('run', run.id)?.status, 'cancelled')
  assert.equal(fixture.http.operations.length, 0)
  await service.action({ operation: 'config-read', args: {} }, fixture.actor, new AbortController().signal)
})

test('stopping a Session clears only its pending automatic analysis intents', async t => {
  const fixture = await serviceFixture()
  t.after(() => fixture.cleanup())
  const sessionId = brandString<SessionId>('stopped-import-session')
  const state = { version: 1, styleId: 'collection', draftId: 'draft', revision: 1, actor: { ...fixture.actor, sessionId }, pending: true }
  const other = { ...state, actor: { ...fixture.actor, sessionId: 'other-session' } }
  await fixture.repository.commit({ aggregateId: 'reference-organization:collection:stopped-import-session', expectedRevision: 0, operationId: 'pending', request: {}, records: [], state })
  await fixture.repository.commit({ aggregateId: 'reference-organization:collection:other-session', expectedRevision: 0, operationId: 'other-pending', request: {}, records: [], state: other })
  const organization = new ReferenceOrganization(new CuratorDomain(fixture.profileId, fixture.repository), async () => { throw new Error('Cancellation must not start another analysis') })
  await organization.stopForSession(sessionId)
  assert.deepEqual(fixture.repository.manifestState('reference-organization:collection:stopped-import-session')?.state, { ...state, pending: false })
  assert.deepEqual(fixture.repository.manifestState('reference-organization:collection:other-session')?.state, other)
})
