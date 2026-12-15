import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { resolveConfig } from '../config-schema.js'
import { AfpService } from '../src/host/afp-service.js'
import { agentError } from '../src/host/afp-agent-errors.js'
import { formatTaskProgress } from '../src/client/afp-task-progress.js'
import { createAfpClientStore } from '../src/client/afp-client-store.js'
import zh from '../src/client/locales/zh.json' with { type: 'json' }
import en from '../src/client/locales/en.json' with { type: 'json' }

const signal = () => new AbortController().signal
const photo = (id, guid = id, title = id) => ({ id, guid, title, caption: 'Homemade meal with vegetables' })
async function fixture(t, overrides = {}) {
  const home = await mkdtemp(join(tmpdir(), 'afp-parallel-'))
  const config = resolveConfig({ maxConcurrentRefreshRuns: 2, maxSearchRequests: 1, targetPerCategory: 1,
    batchSize: 1, maxBatches: 1, ...overrides })
  const rows = [{ name: 'First', id: 'a', docsCount: 1, isPrivate: true, lastContentUpdate: '2026-12-15T01:00:00Z' }]
  const jobs = [], hosts = [], reads = [], previews = [], warnings = []
  const client = {
    listSelections: async () => structuredClone(rows),
    getSelection: async id => { reads.push(id); return { docs: ['reserved-' + id] } },
    searchPhotos: async () => ({ docs: [], hasMore: false }),
  }
  const connection = { status: async () => ({ credentials: {} }), open: async () => ({ account: 'test', client,
    previewClient: { getPreviewBytes: async id => { previews.push(id); return { bytes: new Uint8Array([255, 216, 255]), contentType: 'image/jpeg' } } },
    visionClient: { classify: async () => ({ category: 'food', confidence: .99, keep: true, reason: 'Food' }) },
  }) }
  const create = async () => {
    const host = new AfpService({ profileContext: { home, dir: join(home, 'profile') },
      logger: { warn: message => warnings.push(message) },
      jobs: { start(spec) { jobs.push(spec.run({ append() {}, updateProgress() {} })); return 'job-' + jobs.length } } },
      config, { connection })
    hosts.push(host)
    await host.enable('refresh')
    return host
  }
  const start = async (host, args = { categories: ['food'] }, progress) => {
    const { runId } = await host.startRefresh(args, undefined, signal(), progress)
    return { runId, done: jobs.at(-1).done }
  }
  const pending = async (host, candidate, category = 'food') => {
    const run = await host.store.createRun([category], config)
    run.pending = { category, candidates: [candidate], exhausted: true }
    await host.store.saveRun(run)
    return { runId: run.id }
  }
  t.after(async () => {
    await Promise.all(hosts.map(host => host.dispose()))
    await rm(home, { recursive: true, force: true })
  })
  return { create, start, pending, rows, reads, jobs, client, connection, previews, warnings }
}

test('capacity is reserved before asynchronous createRun and an excess request leaves no report', async t => {
  for (const maxConcurrentRefreshRuns of [0, 9, 1.5]) assert.throws(() => resolveConfig({ maxConcurrentRefreshRuns }))
  const f = await fixture(t), host = await f.create()
  const a = f.start(host), b = f.start(host)
  await assert.rejects(f.start(host), error => {
    assert.equal(agentError(error, 'refresh', 1).code, 'refresh-run-limit')
    return error.code === 'AFP_REFRESH_RUN_LIMIT'
  })
  const tasks = await Promise.all([a, b])
  for (const task of tasks) assert.equal((await task.done).status, 'completed')
  assert.equal((await readdir(join(host.store.profile, 'runs'))).length, 2)
  assert.equal(f.jobs.length, 2)
})

test('two refreshes join one scan; pausing its starter leaves the other transport alive', async t => {
  const f = await fixture(t), host = await f.create()
  const reading = Promise.withResolvers(), joined = Promise.withResolvers(), release = Promise.withResolvers()
  let lists = 0
  f.client.listSelections = async () => { lists++; return f.rows }
  f.client.getSelection = async id => { f.reads.push(id); reading.resolve(); await release.promise; return { docs: ['x'] } }
  const a = await f.start(host)
  await reading.promise
  const b = await f.start(host, undefined, event => { if (event.collectionTotal) joined.resolve() })
  await joined.promise
  await host.pauseRun(a.runId)
  assert.equal((await a.done).status, 'killed')
  release.resolve()
  assert.equal((await b.done).status, 'completed')
  assert.equal(lists, 1)
  assert.deepEqual(f.reads, ['a'])
  assert.equal(host.collectionCache.flights.size, 0)
})

for (const [kind, other] of [['id', photo('one', 'next')], ['guid', photo('two', 'one')],
  ['movie-poster', photo('two', 'two', 'ONE!')]]) {
  test('parallel pending candidates share a single review by ' + kind, async t => {
    const f = await fixture(t), host = await f.create()
    const started = Promise.withResolvers(), finish = Promise.withResolvers()
    const open = f.connection.open
    const category = kind === 'movie-poster' ? kind : 'food'
    f.connection.open = async () => ({ ...await open(), visionClient: { classify: async () => {
      started.resolve()
      await finish.promise
      return { category, confidence: .99, keep: true, posterRole: 'standalone-poster', frameOrientation: 'portrait',
        posterLanguage: 'english', contentType: 'theatrical-feature', titleVisibility: 'clear', reason: 'Clear subject' }
    } } })
    const first = await f.start(host, await f.pending(host, photo('one'), category))
    await started.promise
    const second = await f.start(host, await f.pending(host, other, category))
    const history = await Promise.all([first, second].map(task => host.store.readApprovedHistory('test', task.runId, signal())))
    assert.equal(history.length, 2)
    assert.equal((await second.done).status, 'completed')
    finish.resolve()
    assert.equal((await first.done).status, 'completed')
    assert.deepEqual(f.previews, ['one'])
    assert.equal((await host.store.readRun(first.runId)).decisions[0].keep, true)
    assert.equal((await host.store.readRun(second.runId)).decisions.length, 0)
    assert.equal(host.pool.accounts.size, 0)
    const third = await f.start(host, await f.pending(host, other, category))
    assert.equal((await third.done).status, 'completed')
    assert.deepEqual(f.previews, ['one'])
  })
}

test('daily warming persists only verified membership, shares work, and refreshes changed collections across restart', async t => {
  const f = await fixture(t), first = await f.create()
  f.rows.push({ ...f.rows[0], id: 'b', name: 'Second' })
  first.startDailyCheck()
  await first.warmup.done
  assert.deepEqual(f.reads, ['a', 'b'])
  assert.equal(f.jobs.length, 0)
  await first.dispose()
  const next = await f.create()
  next.startDailyCheck()
  await next.warmup.done
  f.rows[1].lastContentUpdate = '2026-12-15T01:00:01Z'
  const task = await f.start(next)
  assert.equal((await task.done).status, 'completed')
  assert.deepEqual(f.reads, ['a', 'b', 'b'])
  const stats = (await next.diagnostics.read(task.runId)).collectionCache
  assert.equal(stats.hits, 1)
  assert.equal(stats.reads, 1)
  await next.store.mutateCollections('test', async () => {})
  const restarted = await f.create()
  await (await f.start(restarted)).done
  assert.deepEqual(f.reads, ['a', 'b', 'b', 'a', 'b'])
})

test('an expired same-day private snapshot requires fresh candidate membership and a new day warms again', async t => {
  const f = await fixture(t), host = await f.create()
  let now = new Date(2026, 11, 15, 9).getTime()
  t.mock.method(Date, 'now', () => now)
  host.startDailyCheck()
  await host.warmup.done
  now += 3600000
  let checks = 0
  f.client.photoSelectionsByIds = async ids => { checks++; return ids.map(id => ({ id, selections: [{ id: 'a' }] })) }
  const task = await f.start(host, await f.pending(host, photo('one')))
  assert.equal((await task.done).status, 'completed')
  assert.ok(checks > 0)
  assert.deepEqual(f.previews, [])
  assert.deepEqual(f.reads, ['a'])
  now += 86400000
  host.startDailyCheck()
  await host.warmup.done
  assert.deepEqual(f.reads, ['a', 'a'])
})

test('a damaged disk snapshot forces a live read, and a failed directory cannot publish stale data', async t => {
  const f = await fixture(t), host = await f.create()
  host.startDailyCheck()
  await host.warmup.done
  await writeFile(host.collectionCache.file('test'), '{invalid')
  const next = await f.create()
  f.client.listSelections = async () => { throw new Error('HTTP 403') }
  const task = await f.start(next)
  assert.equal((await task.done).status, 'failed')
  assert.equal(next.dedupSnapshot, null)
  assert.ok(f.warnings.some(message => message.includes('cache unavailable')))
})

test('foreground jobs join daily warming, and directory drift prevents publication', async t => {
  const f = await fixture(t), host = await f.create()
  const reading = Promise.withResolvers(), joined = Promise.withResolvers(), release = Promise.withResolvers()
  f.client.getSelection = async id => {
    f.reads.push(id)
    reading.resolve()
    await release.promise
    return { docs: ['x'] }
  }
  host.startDailyCheck()
  const warm = host.warmup.done
  await reading.promise
  const foreground = await f.start(host, undefined, event => { if (event.collectionTotal) joined.resolve() })
  await joined.promise
  f.rows[0].lastContentUpdate = '2026-12-15T02:00:00Z'
  release.resolve()
  await warm
  assert.equal((await foreground.done).status, 'failed')
  assert.deepEqual(f.reads, ['a'])
  assert.equal(host.dedupSnapshot, null)
  assert.ok(f.warnings.some(message => message.includes('background check failed')))
  await assert.rejects(host.store.read(host.collectionCache.file('test')), { code: 'ENOENT' })
})

test('a membership write during a slow scan cannot publish the older snapshot', async t => {
  const f = await fixture(t), host = await f.create()
  f.client.getSelection = async () => {
    await host.membershipWrite(async () => {})
    return { docs: ['x'] }
  }
  const task = await f.start(host)
  assert.equal((await task.done).status, 'failed')
  assert.equal(host.dedupSnapshot, null)
  assert.deepEqual(f.previews, [])
})

test('unrelated tasks share one preview and model permit; cancelling a queued request frees its position', async t => {
  const f = await fixture(t, { concurrency: 1, searchConcurrency: 1 }), host = await f.create()
  for (const limit of [host.pool.preview, host.pool.vision, host.pool.search]) {
    const release = Promise.withResolvers(), waiting = new AbortController()
    const order = []
    const first = limit(signal(), async () => { order.push('one'); await release.promise })
    const second = limit(waiting.signal, () => order.push('two'))
    const third = limit(signal(), () => order.push('three'))
    waiting.abort()
    await assert.rejects(second, { name: 'AbortError' })
    assert.deepEqual(order, ['one'])
    release.resolve()
    await Promise.all([first, third])
    assert.deepEqual(order, ['one', 'three'])
  }
})

test('live progress only displays localized counters, including incomplete or invalid output', () => {
  const show = (event, locale = zh) => formatTaskProgress(JSON.stringify(event), key => locale[key])
  assert.equal(show({ stage: 'collections', collectionCompleted: 7, collectionTotal: 32 }), '核对收藏夹 7/32')
  assert.equal(show({ stage: 'search', pagesFetched: 4 }, en), 'Searched 4 pages')
  assert.equal(show({ stage: 'visual', reviewed: 22, kept: 8, target: 10 }), '已审阅 22 · ' + zh.filter_kept + ' 8/10')
  assert.equal(show({ stage: 'connection' }), zh.agentStageConnection)
  assert.equal(formatTaskProgress('{broken', key => zh[key]), '')
  assert.equal(show({ stage: 'other', text: 'secret' }), '')
})

test('the capacity notice survives polling until a slot becomes available', async () => {
  let refreshAtLimit = true
  const store = createAfpClientStore({ remote: { pluginManager: {
    invokeAction: async (_name, _action, input) => input.operation === 'refresh'
      ? { ok: false, error: { message: 'AFP_REFRESH_RUN_LIMIT' } }
      : { ok: true, value: { output: JSON.stringify({ features: ['refresh'], refreshAtLimit }) } },
    listBundles: async () => ({ ok: true, value: [] }), listPlugins: async () => ({ ok: true, value: [] }),
  } } })
  await store.invoke('refresh', { categories: ['food'] })
  await store.reload()
  assert.equal(store.getSnapshot().error, 'AFP_REFRESH_RUN_LIMIT')
  refreshAtLimit = false
  await store.reload()
  assert.equal(store.getSnapshot().error, '')
  store.dispose()
})
