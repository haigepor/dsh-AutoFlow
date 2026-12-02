/** Read an OPPO rating window and attach selected server originals to a collection. */
import { createHash, randomUUID } from 'node:crypto'
import { mkdir, readFile, readdir, rename, rm, stat, utimes, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { brandString } from '@deepseek-ai/dsh-brand'
import { credentialRef, type CredentialProvider } from '@deepseek-ai/dsh-credentials'
import { z } from 'zod'
import type { CuratorDomain } from '../domain/curator.ts'
import { contentDigest } from '../domain/repository.ts'
import { rasterMime, type AssetFiles } from '../media/assets.ts'
import { SafeHttpClient, type HttpClient } from '../media/network.ts'
import { CuratorError } from '../shared/errors.ts'
import { referenceSchema, type DomainActor } from '../shared/model.ts'
import { imageStorageDeleteSchema } from '../shared/image-storage.ts'
import { serverReferenceCredential, serverReferenceImportSchema, type ServerReferenceCatalog, type ServerReferenceImage, type ServerReferenceKey, type ServerReferenceReceipt } from '../shared/server-references.ts'
import type { CuratorConfig } from './config.ts'
import { importedRecords } from './imports.ts'
import { safeFailure } from './runtime.ts'

const apiOrigin = 'https://api.palmmobi.com'
const mediaOrigin = 'https://shengbo-xjp.oss-ap-southeast-1.aliyuncs.com'
const providerId = 'oppo-customer-feedback'
const language = 'en'
const pageSize = 200
const maxPage = 500
const purpose = 'server-reference'
const responseSchema = z.object({ code: z.number().int(), data: z.unknown() })
const pageSchema = z.object({
  language: z.literal(language), start_time: z.string().max(32), end_time: z.string().max(32),
  page: z.number().int().positive(), pageSize: z.literal(pageSize), total: z.number().int().nonnegative(),
  rows: z.array(z.unknown()).max(pageSize),
})
const itemSchema = z.object({
  item_id: z.string().trim().min(1).max(128),
  type_name: z.string().trim().max(128).nullish(),
  img_url: z.string().max(2048).url(),
  grade: z.string().trim().max(32).nullish(),
  avg_score: z.union([z.string().trim().max(32), z.number()]).nullish(),
})
const savedImageSchema = z.object({ imageId: z.string(), available: z.boolean().default(true) })
const stableKeyPattern = /^[a-f0-9]{16,128}$/i
const isRetryableError = (error: unknown): boolean =>
  typeof error === 'object' && error !== null && 'retryable' in error && error.retryable === true
type Item = Omit<ServerReferenceImage, 'previewPath'> & { url: string }
interface RatingSnapshot { sessionId: string | undefined; expiresAt: number; items: Map<ServerReferenceKey, Item> }

/** Keep the remote URL on the Host and bind selection and previews to the reading Session. */
export class ServerReferences {
  private readonly snapshots = new Map<string, RatingSnapshot>()
  private readonly knownUrls = new Map<string, string>()
  private readonly importing = new Set<string>()
  private cachePrune: Promise<void> | undefined

  constructor(
    private readonly getDomain: () => CuratorDomain,
    private readonly files: AssetFiles,
    private readonly credentials: Pick<CredentialProvider, 'resolve'>,
    private readonly config: () => CuratorConfig,
    private readonly http: HttpClient = new SafeHttpClient({ allowedOrigins: [apiOrigin, mediaOrigin] }),
    private readonly cacheDir?: string,
  ) {}

  /** @param actor Authenticated workbench reader. @param signal Listing lifetime. @returns Complete groups can be derived from this single rating window. */
  async list(actor: DomainActor, signal: AbortSignal): Promise<ServerReferenceCatalog> {
    const credential = await this.credentials.resolve(credentialRef(serverReferenceCredential))
    if (!credential?.value) throw new CuratorError('configuration-required', purpose, 'Enter the OPPO feedback token to load server images.')
    const limits = this.config().limits
    const linked = AbortSignal.any([signal, AbortSignal.timeout(limits.deadlineMs)])
    const items = new Map<ServerReferenceKey, Item>()
    let window: { total: number; startDate: string; endDate: string } | undefined
    let ignored = 0
    for (let page = 1; !window || (page - 1) * pageSize < window.total; page++) {
      const url = new URL('/Customerfeedback/index.html', apiOrigin)
      url.search = new URLSearchParams({ token: credential.value, language, page: String(page), pageSize: String(pageSize) }).toString()
      let response: Awaited<ReturnType<HttpClient['request']>> | undefined
      for (let attempt = 0; ; attempt++) {
        try {
          response = await this.http.request(url.href, { method: 'GET', headers: { accept: 'application/json' }, maxBytes: limits.maxResponseBytes, timeoutMs: limits.requestTimeoutMs, maxRedirects: 0, signal: linked })
          break
        } catch (error) {
          if (linked.aborted || !isRetryableError(error) || attempt >= limits.maxRetryAttempts) throw error
          await wait(limits.retryDelayMs * 2 ** attempt, undefined, { signal: linked })
        }
      }
      const data = this.feedbackPage(response.bytes)
      window ??= { total: data.total, startDate: data.start_time, endDate: data.end_time }
      if (window.total > Math.min(limits.maxGalleryReferenceFiles, pageSize * maxPage)) throw new CuratorError('budget-exhausted', purpose, 'The rating window exceeds the configured gallery browsing limit.')
      if (data.page !== page || data.total !== window.total || data.start_time !== window.startDate || data.end_time !== window.endDate || data.rows.length !== Math.min(pageSize, window.total - (page - 1) * pageSize)) {
        throw new CuratorError('source-protocol-error', purpose, 'The rating window changed during loading. Reload it before selecting images.')
      }
      for (const raw of data.rows) {
        const row = itemSchema.safeParse(raw)
        if (!row.success) { ignored++; continue }
        const value = row.data, image = new URL(value.img_url)
        if (image.origin !== mediaOrigin || image.username || image.password || image.search || image.hash) { ignored++; continue }
        const key = brandString<ServerReferenceKey>(contentDigest({ itemId: value.item_id, url: image.href }).slice(10))
        this.knownUrls.set(key, image.href)
        if (items.has(key)) continue
        const score = value.avg_score === '' || value.avg_score == null ? NaN : Number(value.avg_score)
        items.set(key, { key, url: image.href, itemId: value.item_id, name: value.type_name || value.item_id, grade: value.grade || null, score: Number.isFinite(score) ? score : null })
      }
    }
    linked.throwIfAborted()
    const snapshotId = randomUUID()
    this.snapshots.set(snapshotId, { sessionId: actor.sessionId, expiresAt: Date.now() + limits.sessionGrantTtlMs, items })
    while (this.snapshots.size > Math.max(1, limits.batchCacheMaxViews)) {
      for (const id of this.snapshots.keys()) { this.snapshots.delete(id); break }
    }
    return { snapshotId, startDate: window.startDate, endDate: window.endDate, ignored, items: [...items.values()].map(({ url, ...item }) => ({
      ...item, previewPath: '/api/visual-curator/resource?' + new URLSearchParams({ serverReferenceSnapshot: snapshotId, serverReferenceKey: item.key }),
    })) }
  }

  private feedbackPage(bytes: Buffer) {
    let value: unknown
    try { value = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)) }
    catch (error) { throw new CuratorError('source-protocol-error', purpose, 'The feedback service did not return valid JSON.', { cause: error }) }
    const response = responseSchema.safeParse(value)
    if (response.success && [401, 403].includes(response.data.code)) throw new CuratorError('configuration-required', purpose, 'The OPPO feedback token was rejected.')
    const page = response.success && response.data.code === 200 ? pageSchema.safeParse(response.data.data) : undefined
    if (!page?.success) throw new CuratorError('source-protocol-error', purpose, 'The feedback service did not return a usable rating page.')
    return page.data
  }

  private snapshot(id: string, actor: DomainActor): RatingSnapshot {
    const snapshot = this.snapshots.get(id)
    if (!snapshot || snapshot.expiresAt <= Date.now() || snapshot.sessionId !== actor.sessionId) throw new CuratorError('reference-unavailable', purpose, 'Reload the server image listing before using this selection.')
    return snapshot
  }

  /** @param snapshotId Issued catalog identity. @param key Listed image key. @param actor Authenticated catalog reader. @param signal Preview lifetime. @returns Supported raster bytes. */
  async preview(snapshotId: string, key: string, actor: DomainActor, signal: AbortSignal) {
    const image = this.snapshot(snapshotId, actor).items.get(brandString<ServerReferenceKey>(key))
    if (!image) throw new CuratorError('reference-unavailable', purpose, 'This image does not belong to the active server listing.')
    const bytes = await this.readCachedImage(image.url, this.config().limits.maxImportBytes, signal, image.key)
    return { bytes, mime: rasterMime(bytes) }
  }

  /**
   * Resolves a preview image by stable key across snapshots, disk cache, and persisted asset storage.
   * @param key Listed image content key.
   * @param actor Authenticated catalog reader.
   * @param signal Preview request lifetime.
   * @returns Supported raster bytes and detected MIME type.
   */
  async previewByKey(key: string, actor: DomainActor, signal: AbortSignal) {
    if (!stableKeyPattern.test(key)) throw new CuratorError('reference-unavailable', purpose, 'This image key is invalid.')
    const maxBytes = this.config().limits.maxImportBytes
    if (this.cacheDir) {
      for (const cacheName of [`key-${key}.bin`, `preview-${key}.bin`]) {
        const cached = await this.readCacheFile(join(this.cacheDir, cacheName), maxBytes)
        if (cached) return { bytes: cached, mime: rasterMime(cached) }
      }
    }
    let url = this.knownUrls.get(key)
    if (!url) {
      const now = Date.now()
      for (const snapshot of this.snapshots.values()) {
        if (snapshot.expiresAt > now && snapshot.sessionId === actor.sessionId) {
          const hit = snapshot.items.get(brandString<ServerReferenceKey>(key))
          if (hit) { url = hit.url; break }
        }
      }
    }
    if (url) {
      const bytes = await this.readCachedImage(url, maxBytes, signal, key)
      return { bytes, mime: rasterMime(bytes) }
    }
    const domain = this.getDomain()
    const saved = domain.repository.manifestState(`server-reference-image:${key}`)
    if (saved) {
      const state = savedImageSchema.parse(saved.state)
      if (state.available) {
        const primary = domain.repository.get('imageVersion', state.imageId)
        const asset = primary ? domain.repository.get('asset', primary.assetId) : undefined
        const versions = asset ? this.imageVersions(asset.id, `server-reference-image:${key}`) : []
        const previewBlob = versions.find(version => version.versionKind === 'preview')?.blob
        const normalizedBlob = versions.find(version => version.versionKind === 'normalized')?.blob
        const blob = previewBlob ?? primary?.blob ?? normalizedBlob ?? asset?.originalBlob
        const isOriginalBlob = Boolean(blob && asset?.originalBlob && blob.digest === asset.originalBlob.digest)
        if (blob) {
          try {
            const bytes = Buffer.from(await this.files.read(blob, signal))
            if (bytes.byteLength > maxBytes) throw new CuratorError('budget-exhausted', purpose, 'The cached preview exceeds the allowed byte limit.')
            if (this.cacheDir) {
              const cacheFile = isOriginalBlob ? `key-${key}.bin` : `preview-${key}.bin`
              await this.storeCachedImage(join(this.cacheDir, cacheFile), bytes)
            }
            return { bytes, mime: rasterMime(bytes) }
          } catch (error) {
            if (error instanceof CuratorError) throw error
          }
        }
      }
    }
    throw new CuratorError('reference-unavailable', purpose, 'This image does not belong to an active server listing.')
  }

  private async readCacheFile(filePath: string, maxBytes: number): Promise<Buffer | undefined> {
    try {
      const cached = await readFile(filePath)
      if (cached.byteLength === 0) {
        void rm(filePath, { force: true }).catch(() => {})
        return undefined
      }
      if (cached.byteLength > maxBytes) throw new CuratorError('budget-exhausted', purpose, 'The cached preview exceeds the allowed byte limit.')
      rasterMime(cached)
      void utimes(filePath, new Date(), new Date()).catch(() => {})
      return cached
    } catch (error) {
      if (error instanceof CuratorError) {
        if (error.code === 'budget-exhausted') throw error
        void rm(filePath, { force: true }).catch(() => {})
      }
      return undefined
    }
  }

  private cachePaths(url: string, stableKey?: string) {
    if (!this.cacheDir) return undefined
    const validStableKey = stableKey && stableKeyPattern.test(stableKey) ? stableKey : undefined
    const primaryPath = join(this.cacheDir, validStableKey ? `key-${validStableKey}.bin` : `${createHash('sha256').update(url).digest('hex')}.bin`)
    const legacyPath = validStableKey ? join(this.cacheDir, `${createHash('sha256').update(url).digest('hex')}.bin`) : undefined
    return { primaryPath, legacyPath }
  }

  private async readCachedImage(url: string, maxBytes: number, signal: AbortSignal, stableKey?: string): Promise<Buffer> {
    return (await this.readCachedImageWithSource(url, maxBytes, signal, stableKey)).bytes
  }

  private async readCachedImageWithSource(
    url: string,
    maxBytes: number,
    signal: AbortSignal,
    stableKey?: string,
    onByteProgress?: (progress: { receivedBytes: number; totalBytes?: number }) => void,
  ): Promise<{ bytes: Buffer; fromCache: boolean }> {
    const paths = this.cachePaths(url, stableKey)
    if (!paths) return { bytes: await this.readImage(url, maxBytes, signal, onByteProgress), fromCache: false }
    const primaryHit = await this.readCacheFile(paths.primaryPath, maxBytes)
    if (primaryHit) return { bytes: primaryHit, fromCache: true }
    if (paths.legacyPath) {
      const legacyHit = await this.readCacheFile(paths.legacyPath, maxBytes)
      if (legacyHit) {
        await this.storeCachedImage(paths.primaryPath, legacyHit)
        return { bytes: legacyHit, fromCache: true }
      }
    }
    const bytes = await this.readImage(url, maxBytes, signal, onByteProgress)
    await this.storeCachedImage(paths.primaryPath, bytes)
    return { bytes, fromCache: false }
  }

  private async refreshCachedImage(
    url: string,
    maxBytes: number,
    signal: AbortSignal,
    stableKey?: string,
    onByteProgress?: (progress: { receivedBytes: number; totalBytes?: number }) => void,
  ): Promise<Buffer> {
    const bytes = await this.readImage(url, maxBytes, signal, onByteProgress)
    const paths = this.cachePaths(url, stableKey)
    if (paths) await this.storeCachedImage(paths.primaryPath, bytes)
    return bytes
  }

  private async storeCachedImage(filePath: string, bytes: Buffer): Promise<void> {
    if (!this.cacheDir) return
    const tempPath = `${filePath}.${randomUUID()}.tmp`
    try {
      await mkdir(this.cacheDir, { recursive: true })
      await writeFile(tempPath, bytes)
      await rename(tempPath, filePath)
      this.scheduleCachePrune()
    } catch {
      await rm(tempPath, { force: true }).catch(() => {})
    }
  }

  private scheduleCachePrune(): void {
    if (!this.cacheDir || this.cachePrune) return
    const dir = this.cacheDir
    const maxCacheBytes = Math.min(256 * 1024 * 1024, Math.max(32 * 1024 * 1024, Math.floor(this.config().limits.maxStorageBytes / 8)))
    this.cachePrune = (async () => {
      try {
        const entries = await readdir(dir)
        const files: { path: string; size: number; mtimeMs: number }[] = []
        let total = 0
        for (const name of entries) {
          if (!name.endsWith('.bin')) continue
          const full = join(dir, name)
          try {
            const info = await stat(full)
            if (!info.isFile()) continue
            files.push({ path: full, size: info.size, mtimeMs: info.mtimeMs })
            total += info.size
          } catch {}
        }
        if (total <= maxCacheBytes) return
        files.sort((a, b) => a.mtimeMs - b.mtimeMs)
        for (const file of files) {
          if (total <= maxCacheBytes) break
          await rm(file.path, { force: true }).catch(() => {})
          total -= file.size
        }
      } catch {}
    })().finally(() => { this.cachePrune = undefined })
  }

  private async readImage(
    url: string,
    maxBytes: number,
    signal: AbortSignal,
    onByteProgress?: (progress: { receivedBytes: number; totalBytes?: number }) => void,
  ): Promise<Buffer> {
    const limits = this.config().limits
    for (let attempt = 0; ; attempt++) {
      try {
        const response = await this.http.request(url, {
          method: 'GET',
          headers: { accept: 'image/jpeg,image/png,image/webp' },
          maxBytes,
          timeoutMs: limits.requestTimeoutMs,
          maxRedirects: 0,
          signal,
          ...(onByteProgress ? { onProgress: onByteProgress } : {}),
        })
        return response.bytes
      } catch (error) {
        if (signal.aborted || !isRetryableError(error) || attempt >= limits.maxRetryAttempts) throw error
        await wait(limits.retryDelayMs * 2 ** attempt, undefined, { signal })
      }
    }
  }

  private imageVersions(assetId: string, imageAggregateId: string | undefined) {
    const repository = this.getDomain().repository
    return repository.readSnapshot(() => {
      const owners = new Set([imageAggregateId, repository.ownerOf('asset', assetId)])
      const versions = new Map<string, ReturnType<typeof repository.listIn<'imageVersion'>>[number]>()
      for (const owner of owners) {
        if (owner === undefined) continue
        for (const version of repository.listIn(owner, 'imageVersion')) {
          if (version.assetId === assetId && !versions.has(version.id)) versions.set(version.id, version)
        }
      }
      return [...versions.values()].sort((left, right) => left.id < right.id ? -1 : left.id > right.id ? 1 : 0)
    })
  }

  private imageBlobs(imageId: string) {
    const domain = this.getDomain(), image = domain.require('imageVersion', imageId), asset = domain.require('asset', image.assetId)
    const versions = this.imageVersions(asset.id, domain.repository.ownerOf('imageVersion', imageId))
    if (!versions.some(version => version.id === image.id)) versions.push(image)
    return [...(asset.originalBlob ? [asset.originalBlob] : []), ...versions.map(version => version.blob)]
  }

  /** Check whether a previously imported server image still has all verified local blob files on disk.
   * @param key Listed server image content key.
   * @param signal Optional cancellation signal.
   * @returns True only when the saved receipt is available and every recorded blob passes local verification.
   */
  async hasAvailableImage(key: string, signal: AbortSignal): Promise<boolean> {
    const saved = this.getDomain().repository.manifestState(`server-reference-image:${key}`)
    if (!saved) return false
    const state = savedImageSchema.parse(saved.state)
    if (!state.available) return false
    try {
      for (const blob of this.imageBlobs(state.imageId)) {
        await this.files.verifyReference(blob, signal)
      }
      return true
    } catch (error) {
      signal.throwIfAborted()
      if (safeFailure(error).code === 'reference-unavailable') return false
      throw error
    }
  }

  /** Invalidate reusable import receipts after confirmed deletion without removing their historical records.
   * @param deletion Validated profile-owner image deletion selection.
   * @returns Completion after affected import receipts no longer advertise available image bytes.
   */
  async invalidateStorage(deletion: Pick<z.infer<typeof imageStorageDeleteSchema>, 'all' | 'ids' | 'excludeIds'>): Promise<void> {
    const repository = this.getDomain().repository, selected = new Set<string>(deletion.ids), excluded = new Set<string>(deletion.excludeIds)
    for (const saved of repository.manifestStates('server-reference-image:')) {
      const state = savedImageSchema.parse(saved.state)
      if (!state.available || !this.imageBlobs(state.imageId).some(blob => deletion.all ? !excluded.has(blob.digest) : selected.has(blob.digest))) continue
      await repository.commit({ aggregateId: saved.aggregateId, expectedRevision: saved.revision, operationId: `${saved.aggregateId}:invalidate:${saved.revision}`, request: { available: false }, records: [], state: { imageId: state.imageId, available: false } })
    }
  }

  private originalBlobDigest(imageId: string): string | undefined {
    const domain = this.getDomain(), image = domain.require('imageVersion', imageId), asset = domain.require('asset', image.assetId)
    return asset.originalBlob?.digest
  }

  private async ensureImageFiles(
    imageId: string,
    load: (options?: { bypassCache?: boolean }) => Promise<{ bytes: Buffer; fromCache: boolean }>,
    signal: AbortSignal,
  ): Promise<boolean> {
    const verify = async () => { for (const blob of this.imageBlobs(imageId)) await this.files.verifyReference(blob, signal) }
    try { await verify(); return false }
    catch (error) {
      signal.throwIfAborted()
      if (safeFailure(error).code !== 'reference-unavailable') throw error
    }
    let loaded = await load()
    const expectedOriginalDigest = this.originalBlobDigest(imageId)
    if (loaded.fromCache && expectedOriginalDigest && createHash('sha256').update(loaded.bytes).digest('hex') !== expectedOriginalDigest) {
      loaded = await load({ bypassCache: true })
    }
    await this.files.importBytes(loaded.bytes, undefined, signal)
    // The existing image identity is retained only when the restored bytes satisfy its saved digests.
    await verify()
    return true
  }

  /** @param args Explicit selection and collection revision. @param actor Authenticated workbench writer. @param signal Import lifetime. @param onProgress Optional live progress observer for streaming downloads and storage writes. @returns Confirmed results after saved image bytes have been verified or restored; history is retained. */
  async import(
    args: unknown,
    actor: DomainActor,
    signal: AbortSignal,
    onProgress?: (progress: { key: string; phase: 'locating' | 'downloading' | 'saving' | 'done'; receivedBytes: number; totalBytes?: number }) => void,
  ): Promise<ServerReferenceReceipt> {
    const input = serverReferenceImportSchema.parse(args), limits = this.config().limits
    if (input.keys.length > limits.maxImportFiles || new Set(input.keys).size !== input.keys.length) throw new CuratorError('invalid-input', purpose, 'Choose a bounded set of distinct server images.')
    const selected = this.snapshot(input.snapshotId, actor).items
    const images = input.keys.map(key => {
      const image = selected.get(key)
      if (!image) throw new CuratorError('reference-unavailable', purpose, 'A selected image is no longer listed.')
      return image
    })
    if (this.importing.has(input.styleId)) throw new CuratorError('constraint-conflict', purpose, 'Wait for the current server image import to finish.')
    const domain = this.getDomain()
    const append = domain.beginReferenceAppend(input.styleId, input.expectedRevision, actor)
    this.importing.add(input.styleId)
    const linked = AbortSignal.any([signal, AbortSignal.timeout(limits.deadlineMs)])
    let revision = input.expectedRevision
    let remainingBytes = limits.maxDownloadBytes
    const results: ServerReferenceReceipt['results'] = []
    try {
      for (const image of images) {
        linked.throwIfAborted()
        try {
          onProgress?.({ key: image.key, phase: 'locating', receivedBytes: 0 })
          const reference = append.findBySource(providerId, image.key)
          if (reference) {
            const judgment = input.role === 'positive' ? 'accept' : 'reject'
            if (reference.intent.kind !== 'overall' || !domain.referenceJudgments(reference).some(item => item.judgment.kind === 'style-verdict' && item.judgment.value === judgment)) throw new CuratorError('constraint-conflict', purpose, 'This image already has a different reference role.')
          }
          const aggregateId = 'server-reference-image:' + image.key
          const saved = domain.repository.manifest(aggregateId)
          const reportDownload = (progress: { receivedBytes: number; totalBytes?: number }) => {
            onProgress?.({ key: image.key, phase: 'downloading', receivedBytes: progress.receivedBytes, ...(progress.totalBytes !== undefined ? { totalBytes: progress.totalBytes } : {}) })
          }
          const load = async (options?: { bypassCache?: boolean }): Promise<{ bytes: Buffer; fromCache: boolean }> => {
            if (!remainingBytes) throw new CuratorError('budget-exhausted', purpose, 'The server image import download limit was reached.')
            const maxImportBytes = Math.min(remainingBytes, limits.maxImportBytes)
            const result = options?.bypassCache
              ? { bytes: await this.refreshCachedImage(image.url, maxImportBytes, linked, image.key, reportDownload), fromCache: false }
              : await this.readCachedImageWithSource(image.url, maxImportBytes, linked, image.key, reportDownload)
            if (!result.fromCache) remainingBytes = Math.max(0, remainingBytes - result.bytes.length)
            return result
          }
          let imageId: string
          if (saved) {
            const state = savedImageSchema.parse(saved.state)
            imageId = state.imageId
            domain.authorizedImage(imageId, actor)
            onProgress?.({ key: image.key, phase: 'saving', receivedBytes: 0 })
            const restored = await this.ensureImageFiles(imageId, load, linked)
            if (restored || !state.available) await domain.repository.commit({ aggregateId, expectedRevision: saved.revision, operationId: `${aggregateId}:restore:${saved.revision}`, request: { imageId }, records: [], state: { imageId, available: true } })
          }
          else {
            const loaded = await load()
            onProgress?.({ key: image.key, phase: 'saving', receivedBytes: loaded.bytes.length })
            const files = await this.files.importBytes(loaded.bytes, undefined, linked)
            const created = importedRecords(actor.profileId, { kind: 'human', id: actor.id, profileId: actor.profileId }, files, {
              kind: 'provider', providerId, providerAssetId: image.key, accountIdentity: apiOrigin,
              description: image.name + ' · ' + image.itemId, obtainedAt: new Date().toISOString(),
            })
            linked.throwIfAborted()
            const receipt = await domain.repository.commit({ aggregateId, expectedRevision: 0, operationId: aggregateId, request: { key: image.key }, records: created.records, state: { imageId: created.image.id, available: true } })
            imageId = savedImageSchema.parse(receipt.state).imageId
          }
          if (reference) {
            onProgress?.({ key: image.key, phase: 'done', receivedBytes: 0 })
            results.push({ key: image.key, status: 'skipped' })
            continue
          }
          const original = domain.authorizedImage(imageId, actor).image
          const operation = input.operationId + ':' + image.key
          const confirmed = z.object({ id: referenceSchema.shape.id }).parse(await domain.action('reference-confirm', { operationId: operation + ':reference', styleId: input.styleId, imageVersionId: original.id, role: input.role, intent: { kind: 'overall' }, context: {}, viewEvidence: [{ imageVersionId: original.id, versionKind: original.versionKind }] }, actor))
          await append.append(confirmed.id, operation + ':draft', revision)
          revision++
          onProgress?.({ key: image.key, phase: 'done', receivedBytes: 0 })
          results.push({ key: image.key, status: 'added' })
        } catch (error) {
          linked.throwIfAborted()
          const failure = safeFailure(error)
          results.push({ key: image.key, status: 'failed', code: failure.code, failure })
        }
      }
      return { results }
    } finally { this.importing.delete(input.styleId) }
  }
}
