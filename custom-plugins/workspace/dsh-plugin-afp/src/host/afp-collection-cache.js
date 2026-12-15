import { join } from 'node:path'
import { digest } from './afp-state-store.js'
import { collectionFingerprint, reservedIds } from './afp-refresh-workflow.js'

function today(time) {
  return new Date(time).toDateString() === new Date(Date.now()).toDateString()
}

function validSnapshot(record, account) {
  if (record.account !== account || !Number.isSafeInteger(record.verifiedAt) || record.verifiedAt > Date.now()
    || !record.collections || typeof record.collections !== 'object' || Array.isArray(record.collections)) return false
  return Object.entries(record.collections).every(([key, entry]) => {
    if (!entry || !Number.isSafeInteger(entry.readAt) || entry.readAt > Date.now()
      || typeof entry.fingerprint !== 'string' || !Array.isArray(entry.ids)
      || !entry.ids.every(id => typeof id === 'string' && id.trim()) || new Set(entry.ids).size !== entry.ids.length) return false
    const fields = JSON.parse(entry.fingerprint)
    return Array.isArray(fields) && fields[0] === key && (fields[2] === null || fields[2] === entry.ids.length)
  })
}

/** One scan owns its authenticated transport. Waiters own their checkpoints and deadlines. */
class Scan {
  constructor() {
    this.controller = new AbortController()
    this.waiters = new Set()
    this.stats = { hits: 0, reads: 0, longestReadMs: 0 }
  }

  async join(waiter) {
    const { signal } = waiter
    this.waiters.add(waiter)
    let reject
    const stopped = new Promise((_, fail) => { reject = fail })
    waiter.stop = error => {
      this.waiters.delete(waiter)
      if (!this.waiters.size) this.controller.abort(error)
      reject(error)
    }
    const abort = () => waiter.stop(signal.reason)
    signal.addEventListener('abort', abort, { once: true })
    try {
      if (this.latest) waiter.progress?.(this.latest)
      return await Promise.race([this.done, stopped])
    } finally {
      signal.removeEventListener('abort', abort)
      this.waiters.delete(waiter)
      if (!this.waiters.size && !this.settled) {
        this.controller.abort()
        await Promise.allSettled([this.done])
      }
      if (waiter.saving) await Promise.allSettled([waiter.saving])
      if (waiter.trace) waiter.trace.record.collectionCache = { ...this.stats }
    }
  }

  async checkpoint(snapshot) {
    await Promise.all([...this.waiters].map(async waiter => {
      if (!waiter.save) return
      try {
        waiter.saving = waiter.save(snapshot)
        await waiter.saving
      } catch (error) { waiter.stop(error) }
    }))
  }

  progress(event) {
    this.latest = event
    for (const waiter of this.waiters) {
      try { waiter.progress?.(event) }
      catch (error) { waiter.stop(error) }
    }
  }

  async measure(stage, operation) {
    const starts = new Map()
    for (const { trace } of this.waiters) if (trace) starts.set(trace, trace.start(stage))
    let failure
    try { return await operation() }
    catch (error) { failure = error; throw error }
    finally {
      for (const { trace } of this.waiters) if (starts.has(trace)) trace.end(stage, starts.get(trace), failure)
    }
  }
}

/** Profile-local membership cache. Only completed, generation-matched scans can be reused. */
export class CollectionCache {
  constructor(store, config, connect, pool, warn) {
    this.store = store
    this.config = config
    this.connect = connect
    this.pool = pool
    this.warn = warn
    this.flights = new Map()
    this.snapshot = null
    this.version = 0
    this.writers = 0
    this.invalidatedAt = null
  }

  invalidate() {
    this.snapshot = null
    this.version++
    this.invalidatedAt = Date.now()
  }

  file(account) { return join(this.store.profile, 'collection-cache', digest(account) + '.json') }

  async load(account, generation) {
    if (generation.writing || this.writers) return null
    let record = this.snapshot
    if (record?.account !== account) {
      if (!this.config.dailyCollectionCache) return null
      try {
        record = await this.store.read(this.file(account))
        if (!validSnapshot(record, account)) throw new Error('Invalid AFP collection cache')
      } catch (error) {
        if (error.code !== 'ENOENT') this.warn('AFP collection cache unavailable; reading live membership', error)
        return null
      }
    }
    if (record.generation !== generation.id || this.invalidatedAt !== null && record.verifiedAt <= this.invalidatedAt) return null
    return today(record.verifiedAt) || !record.verifiedAt ? record : null
  }

  needsCandidateCheck(cached, settings, client) {
    if (!cached || !this.config.dailyCollectionCache || !today(cached.verifiedAt)
      || typeof client.photoSelectionsByIds !== 'function') return false
    const entries = Object.values(cached.collections)
    return entries.some(entry => Date.now() - entry.readAt >= settings.dedupSnapshotTtlMs)
      && entries.every(entry => {
        const fields = JSON.parse(entry.fingerprint)
        return fields[5] === true && fields[2] === entry.ids.length && Number.isFinite(Date.parse(fields[3]))
      })
  }

  async warm(signal) {
    if (!this.config.dailyCollectionCache || !this.config.dedupSnapshotTtlMs || this.config.dedupReadMode !== 'full') return
    const { account } = await this.connect(signal)
    const generation = await this.store.collectionGeneration(account)
    const existing = await this.load(account, generation)
    if (existing && today(existing.verifiedAt)) return
    await this.read({ account, generation, settings: this.config, fresh: true, background: true }, { signal })
  }

  async read(options, waiter) {
    waiter.signal.throwIfAborted()
    const { account, generation, fresh, settings } = options
    const version = this.version
    const hasPrevious = Object.keys(options.previous?.collections ?? {}).length > 0
    const force = fresh || generation.writing || this.writers > 0 || !settings.dedupSnapshotTtlMs
      || (!options.cached && !hasPrevious)
    const key = JSON.stringify([account, generation.id, version])
    let scan = this.flights.get(key)
    if (scan && !scan.controller.signal.aborted && (scan.force || !force && settings.dedupSnapshotTtlMs >= scan.ttl)) {
      return scan.join(waiter)
    }
    scan = new Scan()
    scan.force = force
    scan.ttl = force ? 0 : settings.dedupSnapshotTtlMs
    this.flights.set(key, scan)
    scan.done = this.run(scan, options, version).finally(() => {
      scan.settled = true
      if (this.flights.get(key) === scan) this.flights.delete(key)
    })
    return scan.join(waiter)
  }

  async run(scan, { account, settings, generation, previous, cached, background }, version) {
    const signal = scan.controller.signal
    const service = await this.connect(signal)
    if (service.account !== account) throw new Error('AFP account changed during preparation')
    const client = {
      listSelections: () => this.pool.collection(signal, () => service.client.listSelections()),
      getSelection: id => this.pool.collection(signal, () => service.client.getSelection(id)),
    }
    const checkpoint = { generation: generation.id, collections: previous?.collections ?? {} }
    const started = Date.now()
    let complete = true
    const ids = await reservedIds(client, signal, {
      concurrency: settings.collectionConcurrency, checkpoint, ttlMs: scan.ttl,
      cachedCollections: cached?.collections, invalidatedAt: this.invalidatedAt,
      onCheckpoint: value => scan.checkpoint(value), onProgress: event => scan.progress(event),
      measure: (stage, operation) => scan.measure(stage, operation),
      onStats: ({ reusable, durationMs, countMatches }) => {
        if (reusable) scan.stats.hits++
        else {
          scan.stats.reads++
          scan.stats.longestReadMs = Math.max(scan.stats.longestReadMs, durationMs)
        }
        if (!countMatches) complete = false
      },
    })
    signal.throwIfAborted()
    if (background) {
      const rows = await client.listSelections()
      const named = rows.filter(row => String(row.name ?? '').trim())
      if (new Set(named.map(row => row.id)).size !== Object.keys(checkpoint.collections).length
        || named.some(row => collectionFingerprint(row) !== checkpoint.collections[row.id]?.fingerprint)) {
        throw new Error('AFP directory changed during background check')
      }
    }
    if ((await this.store.collectionGeneration(account)).id !== generation.id || version !== this.version) {
      throw new Error('AFP membership changed during preparation')
    }
    if (!complete && background) throw new Error('AFP collection count changed during synchronization')
    if (!this.writers && !generation.writing && settings.dedupSnapshotTtlMs) {
      const entries = Object.values(checkpoint.collections)
      const verifiedAt = complete && entries.every(entry => today(entry.readAt)) ? started : 0
      const record = { schema: 1, account, ...checkpoint, verifiedAt }
      const changed = scan.stats.reads > 0 || !cached || Object.keys(cached.collections).length !== entries.length
      if (this.config.dailyCollectionCache && verifiedAt && changed) {
        try {
          await this.store.lock('cache:' + this.store.profile + ':' + account, async () => {
            signal.throwIfAborted()
            const latest = await this.store.collectionGeneration(account)
            if (latest.id === generation.id && this.version === version) await this.store.write(this.file(account), record)
          })
        } catch (error) {
          signal.throwIfAborted()
          this.warn('AFP membership verified but cache was not saved', error)
          if (background) throw error
        }
      }
      signal.throwIfAborted()
      if (this.version === version) this.snapshot = record
    }
    return { ids, checkpoint }
  }
}
