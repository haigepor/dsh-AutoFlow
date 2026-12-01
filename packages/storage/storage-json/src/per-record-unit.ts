/**
 * One opened JSON unit in `per-record` layout: the unit is a directory at
 * `dir`, holding one document per record under `<dir>/<table>/<key>.json`
 * plus `global.json` for the global slot. The directory is the state — this
 * unit holds NO in-memory state of its own: `loadAll` re-reads the tree, each
 * put or delete touches one durable document, and a batch delete renames its
 * documents out of the readable set before unlinking them. The domain layer owns the live
 * in-memory tables (seeded by the open-time `loadAll`) and serializes writes
 * through its write chain. A rejected write leaves domain memory unchanged;
 * a failed deletion restores its staged documents or quarantines the unit
 * with `unknown-state` when restoration cannot be established.
 *
 * Per-record contract: a record document that is malformed or stamped with a
 * version outside the accepted set (the descriptor's current version plus
 * its `compatibleVersions`) reads as an absent record — one bad or stale
 * file never bricks the whole unit, and an unaccepted version stamp discards
 * the record instead of migrating it. Record keys become path segments, so
 * they must be path-safe (`[a-zA-Z0-9_-]+`); an unsafe key rejects at write.
 *
 * Legacy bootstrap: when the new tree has no declared table directory or
 * global document, a whole-unit file `<root>/<name>.json` seeds
 * per-record documents, provided its stored unit version is in the accepted
 * set — a legacy file stamped with any other version is left alone and reads
 * as the empty unit. An existing declared table directory, even when empty,
 * or a declared global document suppresses the bootstrap for the whole unit.
 * The legacy file is never changed or deleted.
 * @module @deepseek-ai/dsh-storage-json/src/per-record-unit
 */

import { mkdir, readFile, readdir, rename, rm, stat } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import type { Dirent } from 'node:fs'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { StorageError } from '@deepseek-ai/dsh-storage'
import type { KvUnit, KvUnitDescriptor } from '@deepseek-ai/dsh-storage'
import { fsyncDirectory, writeAtomic } from './atomic.ts'
import { parseRecord, serializeRecord } from './format.ts'
import type { UnitState } from './format.ts'

/** Keys become path segments in this layout; this set is path-safe on every OS. */
const SAFE_KEY_RE = /^[a-zA-Z0-9_-]+$/

/**
 * Open one `per-record`-layout unit under `root`: the unit directory is
 * `<root>/<name>/`. Loads lazily on the first `loadAll` — this unit holds no
 * state, so opening touches nothing on the medium.
 * @param descriptor - Static identity and shape of the unit.
 * @param root - Absolute backend root directory.
 * @param onClose - Backend callback releasing the unit's open-slot.
 * @param readConcurrency - Validated maximum simultaneous document reads for each load.
 * @returns the opened unit.
 */
export function openPerRecordUnit(
  descriptor: KvUnitDescriptor,
  root: string,
  onClose: () => void,
  readConcurrency: number,
): Promise<KvUnit> {
  return Promise.resolve(new PerRecordJsonUnit(descriptor, join(root, descriptor.name), onClose, readConcurrency))
}

/**
 * Read every record document under the unit directory: each declared table's
 * `<key>.json` files plus `global.json`. A missing directory is the empty
 * unit (materialization defers to the first write); a foreign document
 * (missing, malformed, or stamped with an unaccepted version) reads as an absent
 * record, per the per-record contract.
 * @param descriptor - Static identity and shape of the unit.
 * @param dir - Absolute unit directory path.
 * @returns the authoritative state reconstructed from the tree.
 */
async function loadPerRecordState(descriptor: KvUnitDescriptor, dir: string, readConcurrency: number): Promise<UnitState> {
  const versions = acceptedStamps(descriptor)
  const state: UnitState = {
    version: descriptor.version,
    global: null,
    tables: new Map(descriptor.tables.map(table => [table, new Map<string, unknown>()])),
  }
  let entries: Dirent[] | undefined
  try {
    entries = await readdir(dir, { withFileTypes: true })
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
    // Missing directory = empty unit; the legacy bootstrap below still runs
    // (the fresh-upgrade shape is exactly an absent new tree).
  }
  let hasNewState = false
  if (entries !== undefined) {
    for (const entry of entries) {
      if (entry.isDirectory()) {
        const records = state.tables.get(entry.name)
        if (records !== undefined) {
          await loadTableRecords(records, versions, join(dir, entry.name), readConcurrency)
          hasNewState = true
        }
      }
      if (entry.name === 'global.json' && descriptor.hasGlobal) {
        const global = await readRecord(join(dir, entry.name), versions)
        if (global !== undefined) state.global = global
        hasNewState = true
      }
    }
  }
  if (!hasNewState) await bootstrapLegacyUnit(descriptor, dir, state)
  return state
}

/** The version stamps this unit reads as its own: current plus declared compatible versions. */
function acceptedStamps(descriptor: KvUnitDescriptor): readonly number[] {
  return [descriptor.version, ...descriptor.compatibleVersions ?? []]
}

/**
 * Bootstrap an unmaterialized per-record tree from a legacy whole-unit file
 * (`<root>/<name>.json`, the pre-per-record layout). Every declared-table
 * record is copied into a current-version document, while the legacy file is
 * retained unchanged. A missing, foreign (another unit's name), malformed,
 * or non-unit legacy file is left alone, and so is one whose stored unit
 * version is outside the accepted set — migrating records the owner never
 * vouched for would stamp them with the current version and turn a
 * discardable stale cache into schema failures at the domain layer. Other
 * read failures propagate.
 * @param descriptor - Static identity and shape of the unit.
 * @param dir - The per-record unit directory (`<root>/<name>`).
 * @param state - The empty tree state; bootstrapped records are added.
 */
async function bootstrapLegacyUnit(descriptor: KvUnitDescriptor, dir: string, state: UnitState): Promise<void> {
  const legacyPath = join(dirname(dir), `${descriptor.name}.json`)
  let text: string | undefined
  try {
    text = await readFile(legacyPath, 'utf8')
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
    return
  }
  // The legacy document is runtime data: only `unit.name`, `unit.version`,
  // and the tables map shape are checked here — the record values are
  // migrated as-is and the domain layer's schemas judge them.
  let document: { unit?: { name?: unknown; version?: unknown }; tables?: unknown; global?: unknown }
  try {
    document = JSON.parse(text) as { unit?: { name?: unknown; version?: unknown }; tables?: unknown; global?: unknown }
  } catch {
    return // Malformed legacy file: not ours to interpret or delete.
  }
  if (document.unit?.name !== descriptor.name) return
  const stamped = document.unit.version
  if (typeof stamped !== 'number' || !acceptedStamps(descriptor).includes(stamped)) return
  const tables = document.tables
  if (typeof tables !== 'object' || tables === null) return
  const recordsByTable = tables as Record<string, Record<string, unknown>>
  for (const [table, records] of Object.entries(recordsByTable)) {
    const target = state.tables.get(table)
    if (target === undefined) continue
    for (const [key, value] of Object.entries(records)) {
      const path = join(dir, table, `${key}.json`)
      await mkdir(dirname(path), { recursive: true, mode: 0o700 })
      await writeAtomic(path, serializeRecord(descriptor.version, value))
      target.set(key, value)
    }
  }
  if (descriptor.hasGlobal && document.global !== null && document.global !== undefined) {
    await mkdir(dir, { recursive: true, mode: 0o700 })
    await writeAtomic(join(dir, 'global.json'), serializeRecord(descriptor.version, document.global))
    state.global = document.global
  }
}

/**
 * Read one declared table's record documents into `records`.
 */
async function loadTableRecords(
  records: Map<string, unknown>, versions: readonly number[], dir: string, readConcurrency: number,
  keys?: readonly string[],
): Promise<void> {
  const files = keys === undefined ? await readdir(dir, { withFileTypes: true }) : [...new Set(keys)].map(key => ({ name: `${key}.json` }))
  const loaded = new Array<readonly [string, unknown] | undefined>(files.length)
  const pending = files.entries()
  let stopped = false
  const workers = Array.from({ length: Math.min(readConcurrency, files.length) }, async () => {
    while (!stopped) {
      const next = pending.next()
      if (next.done) return
      const [index, file] = next.value
      if (!file.name.endsWith('.json')) continue
      const key = file.name.slice(0, -'.json'.length)
      if (!SAFE_KEY_RE.test(key)) continue
      try {
        const record = await readRecord(join(dir, file.name), versions)
        if (record !== undefined) loaded[index] = [key, record]
      } catch (error) { stopped = true; throw error }
    }
  })
  // A rejected snapshot cannot leave reads racing a close or a caller's retry.
  const settled = await Promise.allSettled(workers)
  const failed = settled.find((result): result is PromiseRejectedResult => result.status === 'rejected')
  if (failed) throw failed.reason
  for (const record of loaded) {
    if (record !== undefined) records.set(...record)
  }
}

/** Read one record document; missing, malformed and stale documents read as absent, while I/O failures reject. */
async function readRecord(path: string, versions: readonly number[]): Promise<unknown> {
  try {
    return parseRecord(await readFile(path, 'utf8'), versions)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined
    throw error
  }
}

/**
 * One opened `per-record`-layout unit. Stateless by design: the directory is
 * the medium and the domain layer owns the live memory. Replacements publish
 * one document; deletions stage and sync their documents before cleanup.
 * Write ordering belongs to the caller (the domain layer's write chain).
 */
export class PerRecordJsonUnit implements KvUnit {
  private closed = false
  private syncReadReady = false
  /** Set when a failed batch could not restore its staged documents. */
  private unusable: StorageError | undefined
  /** In-flight durable writes; close() drains them before releasing the unit. */
  private readonly inFlight = new Set<Promise<void>>()

  constructor(
    private readonly descriptor: KvUnitDescriptor,
    private readonly dir: string,
    private readonly onClose: () => void,
    private readonly readConcurrency: number,
  ) {}

  /** Re-read the tree: the directory is the authoritative state. */
  async loadAll(): Promise<{ tables: Record<string, Record<string, unknown>>; global: unknown }> {
    this.assertOpen()
    const state = await loadPerRecordState(this.descriptor, this.dir, this.readConcurrency)
    const tables: Record<string, Record<string, unknown>> = {}
    for (const [table, records] of state.tables) {
      tables[table] = Object.fromEntries(records)
    }
    return { tables, global: state.global }
  }

  async loadSelected(tables: Readonly<Record<string, 'all' | readonly string[]>>): Promise<{ tables: Record<string, Record<string, unknown>>; global: unknown }> {
    this.assertOpen()
    for (const [table, keys] of Object.entries(tables)) {
      this.tableDir(table)
      if (keys !== 'all') for (const key of keys) assertSafeKey(this.descriptor.name, key)
    }
    await this.assertSelectiveTree()
    const selected: Record<string, Record<string, unknown>> = {}, versions = acceptedStamps(this.descriptor)
    for (const [table, keys] of Object.entries(tables)) {
      const records = new Map<string, unknown>()
      if (keys === 'all') {
        try { await loadTableRecords(records, versions, this.tableDir(table), this.readConcurrency) }
        catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error }
      } else if (keys.length) await loadTableRecords(records, versions, this.tableDir(table), this.readConcurrency, keys)
      selected[table] = Object.fromEntries(records)
    }
    const global = this.descriptor.hasGlobal ? await readRecord(join(this.dir, 'global.json'), versions) : undefined
    return { tables: selected, global: global ?? null }
  }

  async listKeys(table: string): Promise<readonly string[]> {
    this.assertOpen()
    const directory = this.tableDir(table)
    await this.assertSelectiveTree()
    try {
      return (await readdir(directory)).filter(file => file.endsWith('.json') && SAFE_KEY_RE.test(file.slice(0, -5))).map(file => file.slice(0, -5))
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return []
      throw error
    }
  }

  readRecordSync(table: string, key: string): unknown {
    this.assertOpen()
    const directory = this.tableDir(table)
    assertSafeKey(this.descriptor.name, key)
    if (!this.syncReadReady) {
      let entries: Dirent[] = []
      try { entries = readdirSync(this.dir, { withFileTypes: true }) }
      catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error }
      if (!entries.some(entry => entry.isDirectory() && this.descriptor.tables.includes(entry.name) || entry.name === 'global.json' && this.descriptor.hasGlobal)) {
        try {
          statSync(join(dirname(this.dir), `${this.descriptor.name}.json`))
          throw new StorageError('legacy-bootstrap-required', `unit '${this.descriptor.name}' requires its existing eager legacy bootstrap before selective reads`)
        } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error }
      }
      this.syncReadReady = true
    }
    try {
      return parseRecord(readFileSync(join(directory, `${key}.json`), 'utf8'), acceptedStamps(this.descriptor))
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined
      throw error
    }
  }

  private async assertSelectiveTree(): Promise<void> {
    let entries: Dirent[] = []
    try { entries = await readdir(this.dir, { withFileTypes: true }) }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error }
    if (entries.some(entry => entry.isDirectory() && this.descriptor.tables.includes(entry.name) || entry.name === 'global.json' && this.descriptor.hasGlobal)) return
    try { await stat(join(dirname(this.dir), `${this.descriptor.name}.json`)) }
    catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return; throw error }
    throw new StorageError('legacy-bootstrap-required', `unit '${this.descriptor.name}' requires its existing eager legacy bootstrap before selective reads`)
  }

  /** Durably replace one record: its own document, atomically. */
  async putRecord(table: string, key: string, value: unknown): Promise<void> {
    this.assertOpen()
    assertSafeKey(this.descriptor.name, key)
    await this.tracked(this.writeDocument(join(this.tableDir(table), `${key}.json`), value))
  }

  /** Durably delete one record. Idempotent: a missing key is a no-op. */
  deleteRecord(table: string, key: string): Promise<void> {
    return this.deleteRecords(table, [key])
  }

  /**
   * Durably delete many records as one batch. Documents are renamed out of the
   * readable set first; only after the whole batch is staged are the staged
   * copies unlinked. A failure while staging restores the documents it moved,
   * so a rejection normally leaves the batch unapplied. If that restoration
   * itself fails, the readable or durable state is unknown: the unit rejects with
   * `unknown-state` and every later operation on it rejects, while `close`
   * still releases it. Staged directory changes are synced before cleanup on
   * POSIX, so a resolved deletion remains absent after a crash. Cleanup residue
   * is not readable (`open` reads `*.json` documents only).
   */
  async deleteRecords(table: string, keys: readonly string[]): Promise<void> {
    this.assertOpen()
    const dir = this.tableDir(table)
    const unique = [...new Set(keys)]
    for (const key of unique) assertSafeKey(this.descriptor.name, key)
    // Track staging, restoration, and cleanup together so close() drains them.
    await this.tracked(this.removeDocuments(dir, unique))
  }

  /**
   * Remove one batch's documents under a single tracked promise.
   * @param dir - Declared table directory.
   * @param keys - Validated, de-duplicated record keys.
   */
  private async removeDocuments(dir: string, keys: readonly string[]): Promise<void> {
    const staged: Array<{ from: string; to: string }> = []
    try {
      for (const key of keys) {
        const from = join(dir, `${key}.json`)
        const to = `${from}.deleting`
        try {
          await rename(from, to)
        } catch (error: unknown) {
          if ((error as NodeJS.ErrnoException).code === 'ENOENT') continue
          throw error
        }
        staged.push({ from, to })
      }
      if (staged.length > 0) await fsyncDirectory(dir)
    } catch (error: unknown) {
      const restoreFailures: unknown[] = []
      for (const { from, to } of staged) {
        try {
          await rename(to, from)
        } catch (restoreError: unknown) {
          restoreFailures.push(restoreError)
        }
      }
      if (staged.length > 0) {
        try {
          await fsyncDirectory(dir)
        } catch (restoreError: unknown) {
          restoreFailures.push(restoreError)
        }
      }
      if (restoreFailures.length === 0) throw error
      this.unusable = new StorageError(
        'unknown-state',
        `unit '${this.descriptor.name}' could not restore a failed batch delete; its state is unknown`,
        { cause: new AggregateError([error, ...restoreFailures], 'batch delete failed and restoration failed') },
      )
      throw this.unusable
    }
    // The renames already removed the batch from the readable set; unlinking is
    // cleanup, and a failed unlink leaves an unreadable file rather than an entry.
    await Promise.allSettled(staged.map(({ to }) => rm(to, { force: true })))
  }

  /**
   * Move one record's document aside as `<key>.json.bak.<YYYYMMDDHHmm>`. The
   * moved file no longer ends in `.json`, so every later read ignores it; the
   * bytes stay on disk for inspection. A same-minute backup of the same
   * key overwrites the previous backup (the newer bytes are the ones worth
   * keeping).
   */
  async backupRecord(table: string, key: string): Promise<string> {
    this.assertOpen()
    assertSafeKey(this.descriptor.name, key)
    const path = join(this.tableDir(table), `${key}.json`)
    const moved = `${path}.bak.${backupStamp(new Date())}`
    await this.tracked(rename(path, moved))
    return moved
  }

  /** Durably replace the global singleton. Only valid when declared. */
  async setGlobal(value: unknown): Promise<void> {
    this.assertOpen()
    if (!this.descriptor.hasGlobal) {
      throw new Error(`unit '${this.descriptor.name}' does not declare a global slot`)
    }
    await this.tracked(this.writeDocument(join(this.dir, 'global.json'), value))
  }

  /* jscpd:ignore-start -- the two unit classes are standalone; the drain/guard lifecycle mirrors the shared KvUnit contract */
  /** Drain in-flight writes and release the unit. Idempotent. */
  async close(): Promise<void> {
    if (this.closed) {
      await Promise.allSettled(this.inFlight)
      return
    }
    this.closed = true
    await Promise.allSettled(this.inFlight)
    this.onClose()
  }

  private assertOpen(): void {
    if (this.closed) {
      throw new StorageError('closed', `unit '${this.descriptor.name}' is closed`)
    }
    if (this.unusable !== undefined) throw this.unusable
  }
  /* jscpd:ignore-end */

  /** Resolve a declared table's directory; an undeclared table is a caller bug and throws. */
  private tableDir(table: string): string {
    if (!this.descriptor.tables.includes(table)) {
      throw new Error(`unit '${this.descriptor.name}' does not declare table '${table}'`)
    }
    return join(this.dir, table)
  }

  /** Durably replace one document, creating its parent directory. */
  private async writeDocument(path: string, value: unknown): Promise<void> {
    const text = serializeRecord(this.descriptor.version, value)
    await mkdir(dirname(path), { recursive: true, mode: 0o700 })
    await writeAtomic(path, text)
  }

  /** Track one durable write so close() drains it. */
  private tracked(write: Promise<void>): Promise<void> {
    this.inFlight.add(write)
    // Swallow only on the tracking branch: the caller still awaits `write`
    // itself, so rejections stay observed exactly once.
    write.catch(() => {}).finally(() => this.inFlight.delete(write))
    return write
  }
}

/** Local-time `YYYYMMDDHHmm` suffix for backed-up documents. */
function backupStamp(now: Date): string {
  const pad = (value: number): string => String(value).padStart(2, '0')
  return `${String(now.getFullYear())}${pad(now.getMonth() + 1)}${pad(now.getDate())}${pad(now.getHours())}${pad(now.getMinutes())}`
}

/** Reject a record key that would be unsafe as a path segment. */
function assertSafeKey(unit: string, key: string): void {
  if (!SAFE_KEY_RE.test(key)) {
    throw new Error(`unit '${unit}': per-record key '${key}' is not path-safe (must match ${SAFE_KEY_RE})`)
  }
}
