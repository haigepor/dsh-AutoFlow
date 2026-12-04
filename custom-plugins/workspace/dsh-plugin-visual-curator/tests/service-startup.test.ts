/** Provider readiness belongs to Curator operations rather than the whole Host. */
import assert from 'node:assert/strict'
import test from 'node:test'
import { Context } from '@deepseek-ai/cordis'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { SessionId } from '@deepseek-ai/dsh-session'
import { CuratorDomain } from '../src/domain/curator.ts'
import { CuratorService } from '../src/host/service.ts'
import { mountCurator } from '../src/host/plugin.ts'
import { ServerQueue } from '../src/host/server-queue.ts'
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
  const action = service.action({ operation: 'direct-crop-list', args: {} }, fixture.actor, new AbortController().signal)
  await entered.promise
  assert.equal(fixture.repository.list('style').length, 0)
  release.resolve()
  await initialization
  await action
  assert.ok(await action)
})

test('cancelling one readiness wait does not cancel provider recovery', async t => {
  const fixture = await serviceFixture(), release = Promise.withResolvers<void>()
  const service = new CuratorService(fixture.host, fixture.service.config, {
    openDomain: async () => { await release.promise; return new CuratorDomain(fixture.profileId, fixture.repository) },
    providers: fixture.providers,
  })
  t.after(async () => { release.resolve(); await service.dispose(); await fixture.cleanup() })
  const initialization = service.initialize(), caller = new AbortController()
  const action = service.action({ operation: 'direct-crop-list', args: {} }, fixture.actor, caller.signal)
  caller.abort()
  await assert.rejects(action, { name: 'AbortError' })
  release.resolve()
  await initialization
  assert.equal(fixture.repository.list('style').length, 0)
  await service.action({ operation: 'direct-crop-list', args: {} }, fixture.actor, new AbortController().signal)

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
  await assert.rejects(service.action({ operation: 'direct-crop-list', args: {} }, fixture.actor, signal), error => error === failure)
  await assert.rejects(service.whenReady(signal), error => error === failure)
})

test('read-only projections are available before recovery and native registration finish', { timeout: 15_000 }, async t => {
  const fixture = await serviceFixture(), { service, repository } = fixture
  const recovering = Promise.withResolvers<void>(), finishRecovery = Promise.withResolvers<void>(), finishRegistration = Promise.withResolvers<void>()
  t.mock.method(ServerQueue.prototype, 'recover', async () => { recovering.resolve(); await finishRecovery.promise })
  t.after(async () => { finishRecovery.resolve(); finishRegistration.resolve(); await fixture.cleanup() })
  const initialization = service.initialize(), signal = new AbortController().signal
  const unregister = service.registerReadiness(service.whenInitialized(signal).then(() => finishRegistration.promise))
  t.after(unregister)
  let wrote = false, stopped = false, ready = false
  const write = fixture.action('server-queue-configure', { baseUrl: 'https://api.example.test', allowedMediaOrigins: ['https://images.example.test'] }).then(() => { wrote = true })
  const stop = service.stopSessionTasks(brandString<SessionId>('startup-test-session')).then(() => { stopped = true })
  const complete = service.whenReady(signal).then(() => { ready = true })
  await recovering.promise
  const snapshot = await fixture.action('snapshot', { includeImages: false, includeRunSummaries: false, includeStyleSamples: false })
  assert.ok(snapshot && typeof snapshot === 'object' && 'configuration' in snapshot && snapshot.configuration)
  const config = await fixture.action('config-read')
  assert.ok(config && typeof config === 'object' && 'revision' in config)
  const batches = await fixture.action('direct-crop-list')
  assert.ok(batches && typeof batches === 'object' && 'batches' in batches)
  assert.equal(repository.recordIds('style').length, 0)
  assert.deepEqual([wrote, stopped, ready], [false, false, false])
  finishRecovery.resolve(); await initialization
  assert.deepEqual([wrote, stopped, ready], [false, false, false], 'even completed recovery cannot bypass a pending native registration')
  finishRegistration.resolve(); await Promise.all([write, stop, complete])
  assert.deepEqual([wrote, stopped, ready], [true, true, true])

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
  const action = service.action({ operation: 'direct-crop-list', args: {} }, fixture.actor, new AbortController().signal)
  assert.equal(fixture.repository.list('style').length, 0)
  release.resolve()
  await action
  assert.equal((await fixture.jobs.hooks[0]!.done).status, 'completed')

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
