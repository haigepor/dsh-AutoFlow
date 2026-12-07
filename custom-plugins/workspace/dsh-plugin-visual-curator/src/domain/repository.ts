/** Immutable dependencies become visible only through a durable aggregate manifest. */
import { createHash } from 'node:crypto'
import { mkdir } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import * as z from 'zod'
import { defineDomain, domainTable, type Domain, type DomainFacility } from '@deepseek-ai/dsh-storage-domain'
import { withFileLock } from '@deepseek-ai/dsh-atomic-write'
import { CuratorError } from '../shared/errors.ts'
import { recordSchema, jsonSchema, type CuratorRecord, type RecordKind, type RecordOf, type Json } from '../shared/model.ts'

/** @param value JSON-compatible content. @returns Versioned canonical SHA-256 digest. */
export function contentDigest(value: unknown): string {
  return `sha256-v1:${createHash('sha256').update(canonical(value)).digest('hex')}`
}
/** @param value Exact UTF-8 file content. @returns The file's versioned SHA-256 checksum. */
export function fileChecksum(value: string): string { return `sha256-v1:${createHash('sha256').update(value, 'utf8').digest('hex')}` }
function canonical(value: unknown): string {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return JSON.stringify(value)
  if (typeof value === 'number' && Number.isFinite(value)) return JSON.stringify(value)
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`
  if (typeof value === 'object' && value !== null) {
    return `{${Object.entries(value).filter(([, v]) => v !== undefined).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0).map(([k, v]) => `${JSON.stringify(k)}:${canonical(v)}`).join(',')}}`
  }
  throw new CuratorError('invalid-input', 'digest', 'Content is not serializable JSON.')
}
const pointerSchema = z.strictObject({ key: z.string(), kind: z.string(), id: z.string(), digest: z.string() })
/** Final commit contains receipts so a failed response can be recovered after restart. */
export const manifestSchema = z.strictObject({ schemaVersion: z.literal(1), profileId: z.string(), aggregateId: z.string(), revision: z.number().int().positive(), records: z.array(pointerSchema), state: jsonSchema, receipts: z.record(z.string(), z.strictObject({ requestDigest: z.string(), revision: z.number().int().positive(), state: jsonSchema })) })
export type AggregateManifest = z.infer<typeof manifestSchema>

/** @param profileId Profile owning this domain. @returns Profile-isolated storage-domain declaration. */
export function curatorDomainSpecFor(profileId: string) {
  return defineDomain({ name: `visual_curator_${createHash('sha256').update(profileId).digest('hex').slice(0, 24)}`, version: 1, tables: { records: domainTable(recordSchema), manifests: domainTable(manifestSchema) } })
}
/** Default declaration for consumers whose host already isolates storage by profile. */
export const curatorDomainSpec = curatorDomainSpecFor('default')
type StorageHandle = Domain<ReturnType<typeof curatorDomainSpecFor>>
function incrementalDomainSpecFor(profileId: string, loading: 'lazy' | 'eager' = 'lazy') {
  const base = curatorDomainSpecFor(profileId)
  return defineDomain({ name: `${base.name}_delta_v1`, version: 1, layout: 'per-record',
    global: { schema: z.strictObject({ profileId: z.literal(profileId), baseDigest: z.string().nullable() }), initial: { profileId, baseDigest: null as string | null } },
    tables: { ...base.tables, records: loading === 'lazy' ? { ...base.tables.records, loading: 'lazy' } : base.tables.records } })
}
type IncrementalHandle = Domain<ReturnType<typeof incrementalDomainSpecFor>>
const manifestStorageKey = (id: string) => createHash('sha256').update(id).digest('hex')

/** Adapter grants no bypass around the manifest visibility rule. */
export interface DomainAdapter {
  /** Whether objects returned by readRecord are owned exclusively by storage and never mutated in place. */
  readonly immutableReads?: boolean
  /** Whether records validate at first access instead of repository construction. */
  readonly lazyReads?: boolean
  /** Whether manifests have already passed the repository's manifest schema at storage open. */
  readonly prevalidatedManifests?: boolean
  /** Throws if storage has closed or its durable state is unknown. */
  assertReadable?(): void
  /** @param key Immutable physical key. @returns Stored dependency, including uncommitted objects. */
  readRecord(key: string): CuratorRecord | undefined
  /** @param keys Immutable dependencies to prefetch without blocking synchronous reads. @returns Completion after schema validation. */
  hydrateRecords?(keys: readonly string[]): Promise<void>
  /** @param key Immutable dependency key. @returns Whether the dependency needs no prefetch. */
  isRecordLoaded?(key: string): boolean
  /** @param keys Dependencies to evict from memory. @returns After the cache has released the keys. */
  releaseRecords?(keys: readonly string[]): Promise<void>
  /** @returns Current aggregate manifests. */
  manifests(): AggregateManifest[]
  /** @param key Immutable physical key. @param record Validated dependency. */
  writeRecord(key: string, record: CuratorRecord): Promise<void>
  /** @param manifest Single commit point. */
  writeManifest(manifest: AggregateManifest): Promise<void>
  /** @param referenced Keys currently referenced by any manifest. @returns Stored keys absent from the referenced set. */
  orphanRecordKeys?(referenced: ReadonlySet<string>): string[]
  /** @param keys Unreferenced keys to remove from durable storage. @returns Count of deleted record entries. */
  deleteRecordKeys?(keys: readonly string[]): Promise<number>
  /** @returns Completion after storage drains. */
  close(): Promise<void>
}
/** Production persistence over ctx.storageDomain. */
export class StorageDomainAdapter implements DomainAdapter {
  readonly immutableReads = true
  readonly prevalidatedManifests = true
  private recordRefCounts: Map<string, number> | undefined
  /** @param domain Validated base domain. @param incremental Optional authoritative per-record writes over the frozen base. @param lazyReads Whether the incremental table loads and validates records on first access; defaults to the existing explicit-hydration behavior. */
  constructor(private readonly domain: StorageHandle, private readonly incremental?: IncrementalHandle, readonly lazyReads = false) {
    for (const [key, manifest] of incremental?.table('manifests').entries() ?? []) if (key !== manifestStorageKey(manifest.aggregateId)) throw new CuratorError('reference-unavailable', 'storage-open', 'An incremental manifest has a mismatched physical key.')
  }
  /** @param key Immutable dependency key. @returns A schema-validated record; explicit-hydration adapters leave unloaded keys absent, while lazy adapters read them on first access.
   */
  readRecord(key: string): CuratorRecord | undefined {
    const incremental = this.incremental?.table('records')
    if (incremental && !this.lazyReads && !incremental.isLoaded(key)) return undefined
    return incremental?.get(key) ?? this.domain.table('records').get(key)
  }
  async hydrateRecords(keys: readonly string[]): Promise<void> { await this.incremental?.table('records').hydrate(keys) }
  isRecordLoaded(key: string): boolean {
    return !this.incremental || this.incremental.table('records').isLoaded(key)
  }
  async releaseRecords(keys: readonly string[]): Promise<void> {
    if (!this.incremental || !keys.length) return
    try { await this.incremental.table('records').release(keys) }
    catch (error) {
      // A cache eviction can fail after durable storage has already closed.
      void error
    }
  }
  assertReadable(): void {
    void this.domain.table('manifests').size
    void this.incremental?.table('manifests').size
  }
  manifests(): AggregateManifest[] {
    const manifests = new Map(this.domain.table('manifests').entries())
    for (const [, manifest] of this.incremental?.table('manifests').entries() ?? []) {
      manifests.set(manifest.aggregateId, manifest)
    }
    return [...manifests.values()]
  }
  async writeRecord(key: string, record: CuratorRecord): Promise<void> {
    if (!this.incremental) { await this.domain.table('records').put(key, record); return }
    const records = this.incremental.table('records')
    if (!records.isLoaded(key)) await records.hydrate([key])
    const saved = records.get(key) ?? this.domain.table('records').get(key)
    if (saved) {
      if (contentDigest(saved) !== contentDigest(record)) throw new CuratorError('reference-unavailable', 'storage-write', 'An existing immutable record does not match its content key.')
      return
    }
    await records.put(key, record)
  }
  async writeManifest(manifest: AggregateManifest): Promise<void> {
    // 业务聚合 ID 含冒号，按记录存储的文件名使用固定 SHA-256 编码。
    if (!this.incremental) { await this.domain.table('manifests').put(manifest.aggregateId, manifest); return }
    const records = this.incremental.table('records'), unloaded = manifest.records.filter(pointer => !records.isLoaded(pointer.key))
    if (unloaded.length) {
      await records.hydrate(unloaded.map(pointer => pointer.key))
      for (const pointer of unloaded) {
        const value = this.readRecord(pointer.key)
        if (!value || contentDigest(value) !== pointer.digest) throw new CuratorError('reference-unavailable', 'storage-write', 'A manifest dependency is missing or does not match its content key.')
      }
    }
    const manifests = this.incremental.table('manifests')
    const storageKey = manifestStorageKey(manifest.aggregateId)
    const previous = manifests.get(storageKey) ?? this.domain.table('manifests').get(manifest.aggregateId)
    const counts = this.recordRefCounts ??= this.countRecordReferences()
    const previousKeys = new Set(previous?.records.map(pointer => pointer.key))
    const nextKeys = new Set(manifest.records.map(pointer => pointer.key))
    await manifests.put(storageKey, manifest)
    for (const key of nextKeys) {
      if (!previousKeys.has(key)) counts.set(key, (counts.get(key) ?? 0) + 1)
    }
    const replaced: string[] = []
    for (const key of previousKeys) {
      if (nextKeys.has(key)) continue
      const count = counts.get(key)! - 1
      if (count > 0) counts.set(key, count)
      else {
        counts.delete(key)
        replaced.push(key)
      }
    }
    if (!replaced.length) return
    try { await records.release(replaced) }
    catch (releaseError) {
      // Cache eviction is optional after the manifest is durable.
      void releaseError
    }
  }
  private countRecordReferences(): Map<string, number> {
    const counts = new Map<string, number>()
    for (const manifest of this.manifests()) {
      for (const key of new Set(manifest.records.map(pointer => pointer.key))) counts.set(key, (counts.get(key) ?? 0) + 1)
    }
    return counts
  }
  orphanRecordKeys(referenced: ReadonlySet<string>): string[] {
    if (!this.incremental) return []
    const orphans: string[] = []
    for (const key of this.incremental.table('records').keys()) {
      if (!referenced.has(key)) orphans.push(key)
    }
    return orphans
  }
  async deleteRecordKeys(keys: readonly string[]): Promise<number> {
    if (!this.incremental || !keys.length) return 0
    const records = this.incremental.table('records')
    const unloaded = keys.filter(key => !records.isLoaded(key))
    if (!unloaded.length) return await records.deleteMany(keys)
    try {
      await records.hydrate(unloaded)
      return await records.deleteMany(keys)
    } catch (error) {
      void error
      let deleted = 0
      for (const key of keys) {
        try {
          if (!records.isLoaded(key)) await records.hydrate([key])
          if (await records.delete(key)) deleted += 1
        } catch (keyError) {
          void keyError
        }
      }
      return deleted
    }
  }
  async close(): Promise<void> {
    const results = await Promise.allSettled([this.incremental?.close(), this.domain.close()])
    const errors = results.filter((result): result is PromiseRejectedResult => result.status === 'rejected').map(result => result.reason)
    if (errors.length) throw new AggregateError(errors, 'Curator storage could not close every domain.')
  }
}
/** Deterministic failure adapter; durable maps can be reused for simulated restarts. */
export class MemoryDomainAdapter implements DomainAdapter {
  readonly records = new Map<string, CuratorRecord>()
  readonly commits = new Map<string, AggregateManifest>()
  failNextManifest = false
  failNextRecord = false
  readRecord(key: string): CuratorRecord | undefined { return this.records.get(key) }
  manifests(): AggregateManifest[] { return [...this.commits.values()] }
  async writeRecord(key: string, record: CuratorRecord): Promise<void> {
    if (this.failNextRecord) { this.failNextRecord = false; throw new Error('Injected dependency write failure') }
    this.records.set(key, structuredClone(record))
  }
  async writeManifest(manifest: AggregateManifest): Promise<void> {
    if (this.failNextManifest) { this.failNextManifest = false; throw new Error('Injected manifest write failure') }
    this.commits.set(manifest.aggregateId, structuredClone(manifest))
  }
  async close(): Promise<void> {}
}
/** A single aggregate mutation; no dependency becomes visible until state commits. */
export interface CommitInput {
  aggregateId: string
  expectedRevision: number
  operationId: string
  request: unknown
  records: readonly CuratorRecord[]
  state: Json
  /** Drop superseded internal checkpoint receipts when callers never replay prior revisions of this aggregate. */
  pruneReceipts?: boolean
}
/** Returned unchanged on an idempotent retry, even after subsequent edits. */
export interface CommitResult { revision: number; state: Json }

type RecordPointer = AggregateManifest['records'][number]
interface ManifestIndex {
  manifestsById: Map<string, AggregateManifest>
  pointers: Map<string, RecordPointer>
  ownerByIdentity: Map<string, string>
  receiptOwner: Map<string, string>
  idsByKind: Map<string, Set<string>>
  sortedIdsByKind: Map<string, string[]>
  revisionDigest: string | undefined
  sharedIdentities: boolean
}

function indexPointer(index: ManifestIndex, aggregateId: string, pointer: RecordPointer): void {
  const identity = `${pointer.kind}:${pointer.id}`
  const owner = index.ownerByIdentity.get(identity)
  if (owner !== undefined && owner !== aggregateId) {
    index.sharedIdentities = true
    return
  }
  index.pointers.set(identity, pointer)
  if (owner !== undefined) return
  index.ownerByIdentity.set(identity, aggregateId)
  const ids = index.idsByKind.get(pointer.kind) ?? new Set<string>()
  ids.add(pointer.id)
  index.idsByKind.set(pointer.kind, ids)
  index.sortedIdsByKind.delete(pointer.kind)
}

function indexManifests(manifests: AggregateManifest[]): ManifestIndex {
  const index: ManifestIndex = {
    manifestsById: new Map(), pointers: new Map(), ownerByIdentity: new Map(), receiptOwner: new Map(),
    idsByKind: new Map(), sortedIdsByKind: new Map(), revisionDigest: undefined, sharedIdentities: false,
  }
  for (const manifest of manifests) {
    index.manifestsById.set(manifest.aggregateId, manifest)
    for (const pointer of manifest.records) {
      if (index.ownerByIdentity.get(`${pointer.kind}:${pointer.id}`) !== manifest.aggregateId) indexPointer(index, manifest.aggregateId, pointer)
    }
    for (const operationId of Object.keys(manifest.receipts)) {
      if (!index.receiptOwner.has(operationId)) index.receiptOwner.set(operationId, manifest.aggregateId)
      else index.sharedIdentities = true
    }
  }
  return index
}

/** Serial aggregate writer; owns revision checks, request receipts and visibility. */
export class DomainRepository {
  private chain: Promise<void> = Promise.resolve()
  private closed = false
  private readonly prefetchLeases = new Map<string, number>()
  private readonly verifiedObjects = new WeakMap<object, string>()
  private snapshotCache: ManifestIndex | undefined
  private readScope: { identity: object; index: ManifestIndex; records: Map<RecordPointer, CuratorRecord> } | undefined
  /** @param profileId Owning profile. @param adapter Storage-domain or deterministic fixture. @param commitRetry Current finite retry policy for acknowledged-safe file replacement failures. */
  constructor(readonly profileId: string, private readonly adapter: DomainAdapter, private readonly commitRetry?: () => { attempts: number; delayMs: number }) {
    for (const manifest of adapter.manifests()) {
      if (!adapter.prevalidatedManifests) manifestSchema.parse(manifest)
      this.assertProfile(manifest.profileId)
      if (adapter.lazyReads) continue
      for (const pointer of manifest.records) {
        const record = adapter.readRecord(pointer.key)
        if (!record || contentDigest(record) !== pointer.digest) throw new CuratorError('reference-unavailable', 'storage-open', 'Committed data is missing or has changed.')
        if (adapter.immutableReads) this.verifiedObjects.set(record, pointer.digest)
        recordSchema.parse(record)
        this.assertProfile(record.profileId)
      }
    }
  }
  private cachedIndex(): ManifestIndex | undefined {
    this.adapter.assertReadable?.()
    if (!this.adapter.immutableReads) return undefined
    return this.snapshotCache ??= indexManifests(this.adapter.manifests())
  }
  private applyCommittedManifestToCache(previous: AggregateManifest | undefined, manifest: AggregateManifest): void {
    const index = this.snapshotCache
    if (!index) return
    if (index.sharedIdentities) {
      // Existing duplicate owners keep manifest-order precedence.
      this.snapshotCache = undefined
      return
    }
    index.manifestsById.set(manifest.aggregateId, manifest)
    const nextIdentities = new Set(manifest.records.map(pointer => `${pointer.kind}:${pointer.id}`))
    for (const pointer of previous?.records ?? []) {
      const identity = `${pointer.kind}:${pointer.id}`
      if (nextIdentities.has(identity)) continue
      index.pointers.delete(identity)
      index.ownerByIdentity.delete(identity)
      index.idsByKind.get(pointer.kind)?.delete(pointer.id)
      index.sortedIdsByKind.delete(pointer.kind)
    }
    for (const pointer of manifest.records) indexPointer(index, manifest.aggregateId, pointer)
    for (const operationId of Object.keys(previous?.receipts ?? {})) {
      if (!Object.hasOwn(manifest.receipts, operationId)) index.receiptOwner.delete(operationId)
    }
    for (const operationId of Object.keys(manifest.receipts)) index.receiptOwner.set(operationId, manifest.aggregateId)
    index.revisionDigest = undefined
  }
  private readIndex(): ManifestIndex | undefined {
    return this.readScope?.index ?? this.cachedIndex()
  }
  private currentManifest(aggregateId: string): AggregateManifest | undefined {
    const index = this.readIndex()
    return index ? index.manifestsById.get(aggregateId) : this.adapter.manifests().find(manifest => manifest.aggregateId === aggregateId)
  }
  private currentManifests(): AggregateManifest[] {
    const index = this.readIndex()
    return index ? [...index.manifestsById.values()] : this.adapter.manifests()
  }
  /** @param aggregateId Aggregate identity. @returns Cloned current manifest or absence. */
  manifest(aggregateId: string): AggregateManifest | undefined {
    return structuredClone(this.currentManifest(aggregateId))
  }
  /** @param aggregateId Aggregate identity. @returns Cloned state and revision without copying historical receipts. */
  manifestState(aggregateId: string): { aggregateId: string; revision: number; state: Json } | undefined {
    const found = this.currentManifest(aggregateId)
    return found ? { aggregateId: found.aggregateId, revision: found.revision, state: structuredClone(found.state) } : undefined
  }
  /** @param prefix Optional aggregate-ID prefix or prefixes. @returns Cloned states and revisions without copying historical receipts. */
  manifestStates(prefix?: string | readonly string[]): Array<{ aggregateId: string; revision: number; state: Json }> {
    const manifests = this.currentManifests()
    const prefixes = typeof prefix === 'string' ? [prefix] : prefix
    const matched = prefixes === undefined ? manifests : manifests.filter(manifest => prefixes.some(value => manifest.aggregateId.startsWith(value)))
    return matched.map(manifest => ({ aggregateId: manifest.aggregateId, revision: manifest.revision, state: structuredClone(manifest.state) }))
  }
  /**
   * Projects matching aggregate manifests without deep-cloning full state payloads.
   * @param prefix Optional aggregate ID prefix filter.
   * @param read Projection reader evaluated against each matched manifest's metadata and state.
   * @returns Projected values for matching manifests.
   */
  projectManifestStates<T>(prefix: string | readonly string[] | undefined, read: (entry: { aggregateId: string; revision: number; state: Readonly<Json> }) => T): T[] {
    const manifests = this.currentManifests()
    const prefixes = typeof prefix === 'string' ? [prefix] : prefix
    const matched = prefixes === undefined ? manifests : manifests.filter(manifest => prefixes.some(value => manifest.aggregateId.startsWith(value)))
    return matched.map(manifest => read({ aggregateId: manifest.aggregateId, revision: manifest.revision, state: manifest.state }))
  }
  /** @param operationId Durable idempotency key. @returns Independent copy of the matching receipt, without copying unrelated history. */
  receipt(operationId: string): AggregateManifest['receipts'][string] | undefined {
    const found = this.receiptManifest(operationId, this.readIndex())?.receipts[operationId]
    return found ? structuredClone(found) : undefined
  }
  private receiptManifest(operationId: string, index: ManifestIndex | undefined, manifests?: AggregateManifest[]): AggregateManifest | undefined {
    if (!index || Object.hasOwn(Object.prototype, operationId)) {
      return (manifests ?? this.currentManifests()).find(manifest => manifest.receipts[operationId])
    }
    const owner = index.receiptOwner.get(operationId)
    return owner === undefined ? undefined : index.manifestsById.get(owner)
  }
  /** @param prefix Optional aggregate-ID prefix or prefixes applied before cloning private receipts. @returns Independent matching commit manifests, or all manifests when no prefix is supplied. */
  manifests(prefix?: string | readonly string[]): AggregateManifest[] {
    const manifests = this.currentManifests()
    const prefixes = typeof prefix === 'string' ? [prefix] : prefix
    return structuredClone(prefixes === undefined ? manifests : manifests.filter(manifest => prefixes.some(value => manifest.aggregateId.startsWith(value))))
  }
  /** @returns Revision-only cache identity without copying historical requests or responses. */
  revisionDigest(): string {
    const index = this.readIndex()
    if (!index) return contentDigest(this.adapter.manifests().map(manifest => [manifest.aggregateId, manifest.revision]))
    return index.revisionDigest ??= contentDigest(Array.from(index.manifestsById.values(), manifest => [manifest.aggregateId, manifest.revision]))
  }
  /** @returns An opaque identity valid only inside the current synchronous read; absence prevents reuse across independent reads. */
  readSnapshotIdentity(): object | undefined { return this.readScope?.identity }
  /** Reuse verified records only during a synchronous read; caller mutations still receive independent clones.
   * @param read Synchronous projection with no writes or external callbacks.
   * @returns Projection result; nested reads share this scope and exceptions release it.
   */
  readSnapshot<T>(read: () => T): T {
    if (this.readScope) return read()
    const index = this.cachedIndex() ?? indexManifests(this.adapter.manifests())
    this.readScope = { identity: {}, index, records: new Map() }
    try { return read() } finally { this.readScope = undefined }
  }
  /** @param kind Record tag. @param id Logical record ID. @returns Only committed records. */
  get<K extends RecordKind>(kind: K, id: string): RecordOf<K> | undefined {
    const value = this.verifiedRecord(kind, id)
    return value ? structuredClone(value) : undefined
  }
  /** Prefetch only the record kinds needed by asynchronous task recovery.
   * @param kinds Record tags used by the recovering controller.
   * @returns Completion after the selected durable records validate; other records stay unloaded.
   */
  async hydrate(kinds: readonly RecordKind[]): Promise<void> {
    if (!this.adapter.hydrateRecords) return
    const keys = this.adapter.manifests().flatMap(manifest => manifest.records.filter(pointer => kinds.some(kind => kind === pointer.kind)).map(pointer => pointer.key))
    await this.adapter.hydrateRecords([...new Set(keys)])
  }
  /** Prefetch committed dependencies in bounded batches. Adapters without selective reads return an empty list.
   * @param aggregateIds Owning aggregates.
   * @param kinds Record tags needed by the reader.
   * @param chunkSize Maximum keys per batch, defaulting to 64.
   * @param signal Optional cancellation signal. Cancellation releases this call's prefetched keys.
   * @returns Leased cache keys that the reader must release after projecting their records.
   */
  async hydrateAggregates(aggregateIds: readonly string[], kinds: readonly RecordKind[], chunkSize = 64, signal?: AbortSignal): Promise<string[]> {
    if (!this.adapter.hydrateRecords || !this.adapter.isRecordLoaded) return []
    const keys = this.readSnapshot(() => new Set(aggregateIds.flatMap(aggregateId =>
      kinds.flatMap(kind => this.pointersIn(aggregateId, kind).map(pointer => pointer.key)))))
    const pending = [...keys]
    const loaded: string[] = []
    const limit = Math.max(1, Math.floor(chunkSize))
    try {
      for (let offset = 0; offset < pending.length; offset += limit) {
        signal?.throwIfAborted()
        const chunk: string[] = []
        for (const key of pending.slice(offset, offset + limit)) {
          const inCache = this.adapter.isRecordLoaded(key)
          const leases = this.prefetchLeases.get(key)
          if (inCache && leases === undefined) continue
          this.prefetchLeases.set(key, (leases ?? 0) + 1)
          loaded.push(key)
          if (!inCache) chunk.push(key)
        }
        if (chunk.length) await this.adapter.hydrateRecords(chunk)
        if (offset + limit < pending.length) await new Promise<void>(resolveYield => setImmediate(resolveYield))
      }
      signal?.throwIfAborted()
      return loaded
    } catch (error) {
      await this.releaseRecordKeys(loaded)
      throw error
    }
  }
  /** @param keys Leased dependencies. @returns After the last lease's cached bodies have been released. */
  async releaseRecordKeys(keys: readonly string[]): Promise<void> {
    const released: string[] = []
    for (const key of keys) {
      const leases = this.prefetchLeases.get(key)
      if (leases === undefined) continue
      if (leases === 1) { this.prefetchLeases.delete(key); released.push(key) }
      else this.prefetchLeases.set(key, leases - 1)
    }
    if (released.length) await this.adapter.releaseRecords?.(released)
  }
  private assertVerifiedRecord(value: CuratorRecord | undefined, expectedDigest: string): CuratorRecord {
    if (!value) throw new CuratorError('reference-unavailable', 'storage-read', 'Committed data is missing or has changed.')
    if (this.adapter.immutableReads && this.verifiedObjects.get(value) === expectedDigest) return value
    if (contentDigest(value) !== expectedDigest) throw new CuratorError('reference-unavailable', 'storage-read', 'Committed data is missing or has changed.')
    this.assertProfile(value.profileId)
    if (this.adapter.immutableReads) this.verifiedObjects.set(value, expectedDigest)
    return value
  }
  private readPointer<K extends RecordKind>(kind: K, pointer: RecordPointer): RecordOf<K> | undefined {
    const records = this.readScope?.records
    let value = records?.get(pointer)
    if (!value) {
      value = this.assertVerifiedRecord(this.adapter.readRecord(pointer.key), pointer.digest)
      records?.set(pointer, value)
    }
    return value.kind === kind ? value as RecordOf<K> : undefined
  }
  private verifiedRecord<K extends RecordKind>(kind: K, id: string): RecordOf<K> | undefined {
    const index = this.readIndex()
    if (index) {
      const pointer = index.pointers.get(`${kind}:${id}`)
      return pointer ? this.readPointer(kind, pointer) : undefined
    }
    for (const manifest of this.adapter.manifests()) {
      const pointer = manifest.records.find(p => p.kind === kind && p.id === id)
      if (!pointer) continue
      const value = this.readPointer(kind, pointer)
      if (value) return value
    }
    return undefined
  }
  /** Project a small value without cloning the whole committed record. The callback is synchronous, must not mutate or retain its input, and returns cloneable data.
   * @param kind Record tag. @param id Committed identity. @param read Pure same-process projection and the verified record digest.
   * @returns An independent projection, or absence; every read scope verifies the backing record before calling the projection.
   */
  project<K extends RecordKind, T>(kind: K, id: string, read: (record: Readonly<RecordOf<K>>, digest: string) => T): T | undefined {
    return this.readSnapshot(() => {
      const value = this.verifiedRecord(kind, id)
      if (!value) return undefined
      return structuredClone(read(value, this.readScope!.index.pointers.get(`${kind}:${id}`)!.digest))
    })
  }
  /** @param kind Record tag. @param id Committed identity. @returns The owning aggregate, or absence for an unknown record. */
  ownerOf(kind: RecordKind, id: string): string | undefined {
    const index = this.readIndex()
    if (index) return index.ownerByIdentity.get(`${kind}:${id}`)
    return this.adapter.manifests().find(manifest => manifest.records.some(pointer => pointer.kind === kind && pointer.id === id))?.aggregateId
  }
  private pointersIn(aggregateId: string, kind: RecordKind): RecordPointer[] {
    const manifest = this.currentManifest(aggregateId)
    if (!manifest) return []
    const byId = new Map<string, RecordPointer>()
    for (const pointer of manifest.records) {
      if (pointer.kind === kind && !byId.has(pointer.id)) byId.set(pointer.id, pointer)
    }
    return [...byId.values()].sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
  }
  /** @param aggregateId Owning aggregate. @param kind Record tag. @returns Committed IDs in ascending order without reading their bodies, or an empty array for an absent aggregate. */
  recordIdsIn<K extends RecordKind>(aggregateId: string, kind: K): string[] {
    return this.pointersIn(aggregateId, kind).map(pointer => pointer.id)
  }
  /** @param aggregateId Owning aggregate. @param kind Record tag. @returns Independent verified records in ascending ID order, or an empty array for an absent aggregate. */
  listIn<K extends RecordKind>(aggregateId: string, kind: K): RecordOf<K>[] {
    const records: RecordOf<K>[] = []
    for (const pointer of this.pointersIn(aggregateId, kind)) {
      const record = this.readPointer(kind, pointer)
      if (record) records.push(structuredClone(record))
    }
    return records
  }
  /**
   * @param aggregateId Owning aggregate.
   * @param kind Record tag.
   * @param predicate Synchronous predicate that neither mutates nor retains its input.
   * @returns An independent copy of the first verified match in ascending ID order, or absence.
   */
  findIn<K extends RecordKind>(aggregateId: string, kind: K, predicate: (record: Readonly<RecordOf<K>>) => boolean): RecordOf<K> | undefined {
    for (const pointer of this.pointersIn(aggregateId, kind)) {
      const value = this.readPointer(kind, pointer)
      if (value && predicate(value)) return structuredClone(value)
    }
    return undefined
  }
  /**
   * @param aggregateId Owning aggregate.
   * @param kind Record tag.
   * @param read Synchronous projection of the verified record and digest. Return undefined to omit a record.
   * @returns Independent projected values in ascending ID order, or an empty array for an absent aggregate.
   */
  projectIn<K extends RecordKind, T>(aggregateId: string, kind: K, read: (record: Readonly<RecordOf<K>>, digest: string) => T | undefined): T[] {
    const projected: T[] = []
    for (const pointer of this.pointersIn(aggregateId, kind)) {
      const record = this.readPointer(kind, pointer)
      if (!record) continue
      const value = read(record, pointer.digest)
      if (value !== undefined) projected.push(structuredClone(value))
    }
    return projected
  }
  /** @param kind Record tag. @returns Independent committed identities in stable order, without loading record bodies. */
  recordIds<K extends RecordKind>(kind: K): string[] {
    const index = this.readIndex()
    if (!index) return [...new Set(this.adapter.manifests().flatMap(manifest => manifest.records.filter(pointer => pointer.kind === kind).map(pointer => pointer.id)))].sort()
    let sorted = index.sortedIdsByKind.get(kind)
    if (!sorted) {
      sorted = [...(index.idsByKind.get(kind) ?? [])].sort()
      index.sortedIdsByKind.set(kind, sorted)
    }
    return [...sorted]
  }
  /** @param kind Record tag. @returns Committed records in stable ID order. */
  list<K extends RecordKind>(kind: K): RecordOf<K>[] {
    return this.readSnapshot(() => this.recordIds(kind).map(id => this.get(kind, id)).filter((record): record is RecordOf<K> => record !== undefined))
  }
  /** @param kind Record tag. @param predicate Synchronous reader that neither mutates nor retains its input. @returns Independent matching records in stable ID order. */
  filter<K extends RecordKind>(kind: K, predicate: (record: Readonly<RecordOf<K>>) => boolean): RecordOf<K>[] {
    return this.readSnapshot(() => {
      const matches: RecordOf<K>[] = []
      for (const id of this.recordIds(kind)) {
        const value = this.verifiedRecord(kind, id)
        if (value && predicate(value)) matches.push(structuredClone(value))
      }
      return matches
    })
  }
  /** @param kind Record tag. @param predicate Synchronous reader that neither mutates nor retains its input. @returns A copy of the first matching record, or absence. */
  find<K extends RecordKind>(kind: K, predicate: (record: Readonly<RecordOf<K>>) => boolean): RecordOf<K> | undefined {
    const found = this.firstMatch(kind, predicate)
    return found ? structuredClone(found) : undefined
  }
  /** @param kind Record tag. @param predicate Synchronous reader that neither mutates nor retains its input. @returns Whether any committed record matches. */
  some<K extends RecordKind>(kind: K, predicate: (record: Readonly<RecordOf<K>>) => boolean): boolean {
    return this.firstMatch(kind, predicate) !== undefined
  }
  private firstMatch<K extends RecordKind>(kind: K, predicate: (record: Readonly<RecordOf<K>>) => boolean): RecordOf<K> | undefined {
    return this.readSnapshot(() => {
      for (const id of this.recordIds(kind)) {
        const value = this.verifiedRecord(kind, id)
        if (value && predicate(value)) return value
      }
      return undefined
    })
  }
  /** @param kind Record tag. @param read Synchronous projection of the verified record and digest. Return undefined to omit a record. @returns Independent projections in stable ID order. */
  projectAll<K extends RecordKind, T>(kind: K, read: (record: Readonly<RecordOf<K>>, digest: string) => T | undefined): T[] {
    return this.readSnapshot(() => {
      const projected: T[] = []
      for (const id of this.recordIds(kind)) {
        const value = this.verifiedRecord(kind, id)
        if (!value) continue
        const pointer = this.readScope!.index.pointers.get(`${kind}:${id}`)!
        const result = read(value, pointer.digest)
        if (result !== undefined) projected.push(structuredClone(result))
      }
      return projected
    })
  }
  /** @param input Complete aggregate mutation. @returns Original operation receipt after durability. */
  commit(input: CommitInput): Promise<CommitResult> {
    if (this.closed) return Promise.reject(new CuratorError('cancelled', 'storage-commit', 'The curator writer is closed.'))
    const work = this.chain.then(() => this.commitNow(input))
    this.chain = work.then(() => {}, () => {})
    return work
  }
  private async commitNow(input: CommitInput): Promise<CommitResult> {
    const requestDigest = contentDigest(input.request)
    const index = this.cachedIndex()
    const manifests = !index || index.sharedIdentities ? this.adapter.manifests() : undefined
    const receiptManifest = this.receiptManifest(input.operationId, index, manifests)
    const receipt = receiptManifest?.receipts[input.operationId]
    // Receipt lookup precedes revision checks: a retry uses its original revision.
    if (receipt) {
      if (receiptManifest.aggregateId !== input.aggregateId || receipt.requestDigest !== requestDigest) throw new CuratorError('operation-conflict', 'storage-commit', 'Operation ID was already used for different input.')
      return structuredClone({ revision: receipt.revision, state: receipt.state })
    }
    const current = index ? index.manifestsById.get(input.aggregateId) : manifests?.find(manifest => manifest.aggregateId === input.aggregateId)
    if ((current?.revision ?? 0) !== input.expectedRevision) throw new CuratorError('revision-conflict', 'storage-commit', 'The record changed; refresh before saving.', { retryable: true })
    const parsed = input.records.map(record => recordSchema.parse(record))
    const state = jsonSchema.parse(input.state)
    const pointers = [...(current?.records ?? [])]
    const identities = new Set<string>()
    for (const record of parsed) {
      this.assertProfile(record.profileId)
      const identity = `${record.kind}:${record.id}`
      if (identities.has(identity)) throw new CuratorError('invalid-input', 'storage-commit', 'Duplicate record identity in one commit.')
      identities.add(identity)
      const digest = contentDigest(record)
      if (!['style', 'draft', 'feedbackThread', 'run', 'request', 'suggestion'].includes(record.kind)) {
        const previous = this.verifiedRecord(record.kind, record.id)
        if (previous && contentDigest(previous) !== digest) throw new CuratorError('constraint-conflict', 'storage-commit', 'An immutable record cannot be replaced.')
      }
      const owner = index?.ownerByIdentity.get(identity)
      const ownedElsewhere = manifests
        ? manifests.some(other => other.aggregateId !== input.aggregateId && other.records.some(pointer => pointer.kind === record.kind && pointer.id === record.id))
        : owner !== undefined && owner !== input.aggregateId
      if (ownedElsewhere) throw new CuratorError('constraint-conflict', 'storage-commit', 'Record belongs to another aggregate.')
      const key = `${record.kind}-${digest.slice(10)}`
      const oldIndex = pointers.findIndex(p => p.kind === record.kind && p.id === record.id)
      if (oldIndex >= 0) pointers.splice(oldIndex, 1)
      pointers.push({ key, kind: record.kind, id: record.id, digest })
    }
    const revision = input.expectedRevision + 1
    const receipts = input.pruneReceipts
      ? { [input.operationId]: { requestDigest, revision, state } }
      : { ...current?.receipts, [input.operationId]: { requestDigest, revision, state } }
    const manifest = manifestSchema.parse({ schemaVersion: 1, profileId: this.profileId, aggregateId: input.aggregateId, revision, records: pointers, state, receipts })
    for (let i = 0; i < parsed.length; i++) {
      const record = parsed[i]!
      const pointer = pointers.find(p => p.kind === record.kind && p.id === record.id)!
      await this.writeCommitted('record', async () => {
        const saved = this.adapter.readRecord(pointer.key)
        if (saved) { this.assertVerifiedRecord(saved, pointer.digest); return }
        await this.adapter.writeRecord(pointer.key, record)
      })
      if (this.adapter.immutableReads) {
        const stored = this.adapter.readRecord(pointer.key)
        if (stored) this.verifiedObjects.set(stored, pointer.digest)
      }
    }
    try { await this.writeCommitted('manifest', () => this.adapter.writeManifest(manifest)) }
    catch (error) {
      this.snapshotCache = undefined
      throw error
    }
    this.applyCommittedManifestToCache(current, manifest)
    return { revision, state: structuredClone(state) }
  }
  private async writeCommitted(operation: 'record' | 'manifest', write: () => Promise<void>): Promise<void> {
    const policy = this.commitRetry?.() ?? { attempts: 0, delayMs: 0 }
    for (let attempt = 0; ; attempt++) {
      try { await write(); return }
      catch (cause) {
        const parsed = z.object({ code: z.string().max(64).regex(/^[A-Za-z0-9-]+$/) }).safeParse(cause)
        const code = parsed.success ? parsed.data.code : 'unclassified'
        const transient = ['EACCES', 'EPERM', 'EBUSY', 'EAGAIN', 'EMFILE', 'ENFILE'].includes(code)
        if (transient && attempt < policy.attempts) { await wait(policy.delayMs * (attempt + 1)); continue }
        const retryable = transient || ['ENOENT', 'ENOSPC', 'EDQUOT', 'EROFS'].includes(code)
        const disposition = retryable ? 'retryable' : ['unknown-state', 'unclassified', 'EIO'].includes(code) ? 'restart-required' : 'blocked'
        throw new CuratorError('storage-commit-failed', 'storage-commit', `Saving the ${operation} was not acknowledged (${code}). Previously acknowledged checkpoints are retained.`, {
          cause, retryable, storage: { operation, code, attempts: attempt + 1, disposition },
          suggestedAction: retryable ? 'Resolve the storage error, then continue this task from its saved checkpoint. Starting it again only returns the original receipt.' : 'Restart the Host to verify storage before continuing; do not repeat external requests while durability is unknown.',
        })
      }
    }
  }
  /** @param profileId Record owner. */
  assertProfile(profileId: string): void { if (profileId !== this.profileId) throw new CuratorError('owner-denied', 'authorization', 'This record belongs to another profile.') }
  /**
   * Reclaims unreferenced incremental record files in bounded chunks under the writer lock.
   * @param batchSize Maximum orphan keys deleted per write transaction.
   * @param signal Optional abort signal to stop reclamation during close.
   * @returns Total number of deleted orphan record entries.
   */
  async pruneOrphanRecords(batchSize = 100, signal?: AbortSignal): Promise<number> {
    if (this.closed || signal?.aborted || !this.adapter.orphanRecordKeys || !this.adapter.deleteRecordKeys) return 0
    let removed = 0
    const limit = Math.max(1, batchSize)
    for (;;) {
      if (this.closed || signal?.aborted) break
      const work = this.chain.then(async () => {
        if (this.closed || signal?.aborted) return 0
        const referenced = new Set(this.adapter.manifests().flatMap(manifest => manifest.records.map(pointer => pointer.key)))
        const orphans = this.adapter.orphanRecordKeys!(referenced)
        if (!orphans.length) return 0
        return await this.adapter.deleteRecordKeys!(orphans.slice(0, limit))
      })
      this.chain = work.then(() => {}, () => {})
      const deleted = await work
      removed += deleted
      if (deleted === 0) break
      await new Promise<void>(resolveYield => setImmediate(resolveYield))
    }
    return removed
  }
  /** Stop admission, drain committed writes, then close the storage domain. */
  async close(): Promise<void> { this.closed = true; await this.chain; this.snapshotCache = undefined; this.prefetchLeases.clear(); await this.adapter.close() }
}

/** @param lockPath Profile-private file path. @returns Lifecycle disposer after exclusive acquisition. */
export async function acquireProfileWriter(lockPath: string): Promise<() => Promise<void>> {
  const absolute = resolve(lockPath)
  await mkdir(dirname(absolute), { recursive: true, mode: 0o700 })
  let release!: () => void
  let acquired!: () => void
  let failed!: (error: unknown) => void
  const released = new Promise<void>(resolveRelease => { release = resolveRelease })
  const ready = new Promise<void>((resolveReady, rejectReady) => { acquired = resolveReady; failed = rejectReady })
  const holding = withFileLock(absolute, async () => { acquired(); await released }, { waitMs: 0 })
  void holding.catch(cause => failed(new CuratorError('writer-occupied', 'storage-open', 'Another Visual Curator Host owns this profile.', { cause, suggestedAction: 'Stop the other Host and try again.' })))
  await ready
  return async () => { release(); await holding }
}
/** Acquire the writer before opening a second storage cache. */
export async function openCuratorRepository(options: { profileId: string; facility: Pick<DomainFacility, 'open'>; lockPath: string; commitRetry?: () => { attempts: number; delayMs: number } }): Promise<{ repository: DomainRepository; close: () => Promise<void> }> {
  const release = await acquireProfileWriter(options.lockPath)
  let handle: StorageHandle | undefined, incremental: IncrementalHandle | undefined
  try {
    handle = await options.facility.open(curatorDomainSpecFor(options.profileId))
    try { incremental = await options.facility.open(incrementalDomainSpecFor(options.profileId)) }
    catch (error) {
      if (!(error instanceof Error && 'code' in error && error.code === 'legacy-bootstrap-required')) throw error
      // Only the backend's explicit legacy-tree requirement permits its existing bootstrap path.
      incremental = await options.facility.open(incrementalDomainSpecFor(options.profileId, 'eager'))
      await incremental.close(); incremental = undefined
      incremental = await options.facility.open(incrementalDomainSpecFor(options.profileId))
    }
    const baseDigest = contentDigest({ keys: [...handle.table('records').keys()].sort(), manifests: [...handle.table('manifests').entries()].sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0) })
    const marker = incremental.global.get()
    if (marker.baseDigest !== null && marker.baseDigest !== baseDigest) throw new CuratorError('reference-unavailable', 'storage-open', 'The frozen curator base changed after incremental storage was enabled.', { suggestedAction: 'Restore the matching base and incremental directory from the same backup; do not merge files manually.' })
    if (marker.baseDigest === null && (incremental.table('records').size || incremental.table('manifests').size)) throw new CuratorError('reference-unavailable', 'storage-open', 'Incremental records have no confirmed base identity.', { suggestedAction: 'Restore a complete curator storage backup.' })
    // 不搬迁或覆盖旧单文件；新记录仍按“依赖先落盘、清单后可见”的顺序提交。
    const adapter = new StorageDomainAdapter(handle, incremental, true)
    const repository = new DomainRepository(options.profileId, adapter, options.commitRetry)
    if (marker.baseDigest === null) await incremental.global.set({ ...marker, baseDigest })
    return { repository, close: async () => { try { await repository.close() } finally { await release() } } }
  } catch (error) {
    const results = await Promise.allSettled([incremental?.close(), handle?.close()])
    await release()
    const errors = results.filter((result): result is PromiseRejectedResult => result.status === 'rejected').map(result => result.reason)
    if (errors.length) throw new AggregateError([error, ...errors], 'Curator storage initialization and cleanup failed.')
    throw error
  }
}
