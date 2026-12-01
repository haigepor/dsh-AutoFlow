/** Immutable dependencies become visible only through a durable aggregate manifest. */
import { createHash } from 'node:crypto'
import { mkdir } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { z } from 'zod'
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
  /** @param key Immutable physical key. @returns Stored dependency, including uncommitted objects. */
  readRecord(key: string): CuratorRecord | undefined
  /** @param keys Immutable dependencies to prefetch without blocking synchronous reads. @returns Completion after schema validation. */
  hydrateRecords?(keys: readonly string[]): Promise<void>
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
    const storageKey = manifestStorageKey(manifest.aggregateId)
    const previous = this.incremental.table('manifests').get(storageKey) ?? this.domain.table('manifests').get(manifest.aggregateId)
    await this.incremental.table('manifests').put(storageKey, manifest)
    const candidates = previous?.records.filter(pointer => !manifest.records.some(next => next.key === pointer.key)) ?? []
    const allManifests = candidates.length ? this.manifests() : undefined
    const replaced = candidates.filter(pointer => !allManifests!.some(m => m.aggregateId !== manifest.aggregateId && m.records.some(p => p.key === pointer.key))).map(pointer => pointer.key)
    if (replaced.length) await records.release(replaced)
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

/** Serial aggregate writer; owns revision checks, request receipts and visibility. */
export class DomainRepository {
  private chain: Promise<void> = Promise.resolve()
  private closed = false
  private readonly verifiedObjects = new WeakMap<object, string>()
  private snapshotCache: { manifests: AggregateManifest[]; manifestsById: Map<string, AggregateManifest>; pointers: Map<string, AggregateManifest['records'][number]>; idsByKind: Map<string, string[]>; revisionDigest: string } | undefined
  private readScope: { identity: object; pointers: Map<string, AggregateManifest['records'][number]>; idsByKind: Map<string, string[]>; records: Map<string, CuratorRecord | undefined>; revisionDigest: string } | undefined
  /** @param profileId Owning profile. @param adapter Storage-domain or deterministic fixture. @param commitRetry Current finite retry policy for acknowledged-safe file replacement failures. */
  constructor(readonly profileId: string, private readonly adapter: DomainAdapter, private readonly commitRetry?: () => { attempts: number; delayMs: number }) {
    for (const manifest of adapter.manifests()) {
      manifestSchema.parse(manifest)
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
  private cachedIndex() {
    if (!this.adapter.immutableReads) return undefined
    if (!this.snapshotCache) {
      const manifests = this.adapter.manifests()
      const manifestsById = new Map<string, AggregateManifest>()
      const pointers = new Map<string, AggregateManifest['records'][number]>()
      const idsByKind = new Map<string, string[]>()
      const revisions: [string, number][] = []
      for (const manifest of manifests) {
        manifestsById.set(manifest.aggregateId, manifest)
        revisions.push([manifest.aggregateId, manifest.revision])
        for (const pointer of manifest.records) {
          const identity = `${pointer.kind}:${pointer.id}`
          if (!pointers.has(identity)) {
            pointers.set(identity, pointer)
            const ids = idsByKind.get(pointer.kind) ?? []
            ids.push(pointer.id)
            idsByKind.set(pointer.kind, ids)
          }
        }
      }
      this.snapshotCache = { manifests, manifestsById, pointers, idsByKind, revisionDigest: contentDigest(revisions) }
    }
    return this.snapshotCache
  }
  /** @param aggregateId Aggregate identity. @returns Cloned current manifest or absence. */
  manifest(aggregateId: string): AggregateManifest | undefined {
    const cached = this.cachedIndex()
    return structuredClone(cached ? cached.manifestsById.get(aggregateId) : this.adapter.manifests().find(m => m.aggregateId === aggregateId))
  }
  /** @param aggregateId Aggregate identity. @returns Cloned state and revision without copying historical receipts. */
  manifestState(aggregateId: string): { aggregateId: string; revision: number; state: Json } | undefined {
    const cached = this.cachedIndex()
    const found = cached ? cached.manifestsById.get(aggregateId) : this.adapter.manifests().find(m => m.aggregateId === aggregateId)
    return found ? { aggregateId: found.aggregateId, revision: found.revision, state: structuredClone(found.state) } : undefined
  }
  /** @param prefix Optional aggregate-ID prefix or prefixes. @returns Cloned states and revisions without copying historical receipts. */
  manifestStates(prefix?: string | readonly string[]): Array<{ aggregateId: string; revision: number; state: Json }> {
    const manifests = this.cachedIndex()?.manifests ?? this.adapter.manifests()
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
    const manifests = this.cachedIndex()?.manifests ?? this.adapter.manifests()
    const prefixes = typeof prefix === 'string' ? [prefix] : prefix
    const matched = prefixes === undefined ? manifests : manifests.filter(manifest => prefixes.some(value => manifest.aggregateId.startsWith(value)))
    return matched.map(manifest => read({ aggregateId: manifest.aggregateId, revision: manifest.revision, state: manifest.state }))
  }
  /** @param operationId Durable idempotency key. @returns Independent copy of the matching receipt, without copying unrelated history. */
  receipt(operationId: string): AggregateManifest['receipts'][string] | undefined {
    for (const manifest of this.cachedIndex()?.manifests ?? this.adapter.manifests()) if (manifest.receipts[operationId]) return structuredClone(manifest.receipts[operationId])
    return undefined
  }
  /** @param prefix Optional aggregate-ID prefix or prefixes applied before cloning private receipts. @returns Independent matching commit manifests, or all manifests when no prefix is supplied. */
  manifests(prefix?: string | readonly string[]): AggregateManifest[] {
    const manifests = this.cachedIndex()?.manifests ?? this.adapter.manifests()
    const prefixes = typeof prefix === 'string' ? [prefix] : prefix
    return structuredClone(prefixes === undefined ? manifests : manifests.filter(manifest => prefixes.some(value => manifest.aggregateId.startsWith(value))))
  }
  /** @returns Revision-only cache identity without copying historical requests or responses. */
  revisionDigest(): string { return this.readScope?.revisionDigest ?? this.cachedIndex()?.revisionDigest ?? contentDigest(this.adapter.manifests().map(manifest => [manifest.aggregateId, manifest.revision])) }
  /** @returns An opaque identity valid only inside the current synchronous read; absence prevents reuse across independent reads. */
  readSnapshotIdentity(): object | undefined { return this.readScope?.identity }
  /** Reuse verified records only during a synchronous read; caller mutations still receive independent clones.
   * @param read Synchronous projection with no writes or external callbacks.
   * @returns Projection result; nested reads share this scope and exceptions release it.
   */
  readSnapshot<T>(read: () => T): T {
    if (this.readScope) return read()
    const cached = this.cachedIndex()
    if (cached) {
      this.readScope = { identity: {}, pointers: cached.pointers, idsByKind: cached.idsByKind, records: new Map(), revisionDigest: cached.revisionDigest }
      try { return read() } finally { this.readScope = undefined }
    }
    const pointers = new Map<string, AggregateManifest['records'][number]>()
    const idsByKind = new Map<string, string[]>()
    const revisions: [string, number][] = []
    for (const manifest of this.adapter.manifests()) {
      revisions.push([manifest.aggregateId, manifest.revision])
      for (const pointer of manifest.records) {
        const identity = `${pointer.kind}:${pointer.id}`
        if (!pointers.has(identity)) { pointers.set(identity, pointer); const ids = idsByKind.get(pointer.kind) ?? []; ids.push(pointer.id); idsByKind.set(pointer.kind, ids) }
      }
    }
    // 修订身份与指针来自同一次读取；离开同步作用域后不保留历史内容或信任结果。
    this.readScope = { identity: {}, pointers, idsByKind, records: new Map(), revisionDigest: contentDigest(revisions) }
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
  private assertVerifiedRecord(value: CuratorRecord | undefined, expectedDigest: string): CuratorRecord {
    if (!value) throw new CuratorError('reference-unavailable', 'storage-read', 'Committed data is missing or has changed.')
    if (this.adapter.immutableReads && this.verifiedObjects.get(value) === expectedDigest) return value
    if (contentDigest(value) !== expectedDigest) throw new CuratorError('reference-unavailable', 'storage-read', 'Committed data is missing or has changed.')
    this.assertProfile(value.profileId)
    if (this.adapter.immutableReads) this.verifiedObjects.set(value, expectedDigest)
    return value
  }
  private verifiedRecord<K extends RecordKind>(kind: K, id: string): RecordOf<K> | undefined {
    if (this.readScope) {
      const identity = `${kind}:${id}`, { pointers, records } = this.readScope
      if (!records.has(identity)) {
        const pointer = pointers.get(identity)
        if (!pointer) return undefined
        const value = this.assertVerifiedRecord(this.adapter.readRecord(pointer.key), pointer.digest)
        records.set(identity, value)
      }
      const value = records.get(identity)
      return value?.kind === kind ? value as RecordOf<K> : undefined
    }
    const cached = this.cachedIndex()
    if (cached) {
      const pointer = cached.pointers.get(`${kind}:${id}`)
      if (!pointer) return undefined
      const value = this.assertVerifiedRecord(this.adapter.readRecord(pointer.key), pointer.digest)
      return value.kind === kind ? value as RecordOf<K> : undefined
    }
    for (const manifest of this.adapter.manifests()) {
      const pointer = manifest.records.find(p => p.kind === kind && p.id === id)
      if (!pointer) continue
      const value = this.assertVerifiedRecord(this.adapter.readRecord(pointer.key), pointer.digest)
      if (value.kind === kind) return value as RecordOf<K>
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
      return structuredClone(read(value, this.readScope!.pointers.get(`${kind}:${id}`)!.digest))
    })
  }
  /** @param kind Record tag. @returns Independent committed identities in stable order, without loading record bodies. */
  recordIds<K extends RecordKind>(kind: K): string[] {
    const ids = this.readScope ? this.readScope.idsByKind.get(kind) ?? [] : this.cachedIndex()?.idsByKind.get(kind) ?? new Set(this.adapter.manifests().flatMap(manifest => manifest.records.filter(pointer => pointer.kind === kind).map(pointer => pointer.id)))
    return [...ids].sort()
  }
  /** @param kind Record tag. @returns Committed records in stable ID order. */
  list<K extends RecordKind>(kind: K): RecordOf<K>[] {
    return this.readSnapshot(() => this.recordIds(kind).map(id => this.get(kind, id)).filter((record): record is RecordOf<K> => record !== undefined))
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
    const manifests = this.adapter.manifests()
    // Receipt lookup precedes revision checks: a retry uses its original revision.
    for (const manifest of manifests) {
      const receipt = manifest.receipts[input.operationId]
      if (!receipt) continue
      if (manifest.aggregateId !== input.aggregateId || receipt.requestDigest !== requestDigest) throw new CuratorError('operation-conflict', 'storage-commit', 'Operation ID was already used for different input.')
      return structuredClone({ revision: receipt.revision, state: receipt.state })
    }
    const current = this.manifest(input.aggregateId)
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
      if (!['style', 'draft', 'feedbackThread', 'run', 'request', 'suggestion'].includes(record.kind)) {
        const previous = this.get(record.kind, record.id)
        if (previous && contentDigest(previous) !== contentDigest(record)) throw new CuratorError('constraint-conflict', 'storage-commit', 'An immutable record cannot be replaced.')
      }
      for (const other of manifests) {
        if (other.aggregateId !== input.aggregateId && other.records.some(p => p.kind === record.kind && p.id === record.id)) throw new CuratorError('constraint-conflict', 'storage-commit', 'Record belongs to another aggregate.')
      }
      const digest = contentDigest(record)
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
    await this.writeCommitted('manifest', () => this.adapter.writeManifest(manifest))
    this.snapshotCache = undefined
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
  async close(): Promise<void> { this.closed = true; await this.chain; this.snapshotCache = undefined; await this.adapter.close() }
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
