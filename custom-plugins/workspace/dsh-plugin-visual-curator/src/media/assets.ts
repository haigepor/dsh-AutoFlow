import { createHash, randomUUID } from 'node:crypto'
import { constants } from 'node:fs'
import { link, lstat, mkdir, open, readdir, realpath, unlink } from 'node:fs/promises'
import { isAbsolute, join, relative, resolve, sep } from 'node:path'
import sharp from 'sharp'
import type { ImageStorageFileId } from '../shared/image-storage.ts'
import { checkCancelled, invalidInput, MediaError } from './errors.ts'
import { resolveCrop } from './geometry.ts'
import type { CropUsage, ImageGeometry, NormalizedRect, PixelRect } from './geometry.ts'
import type { RemoteImageSource } from '../shared/gallery.ts'
import { remoteReferenceSource } from './remote-reference.ts'
import { imageStorageInventory, isImageStorageBlob, type StorageInventoryEntry } from './storage-directory.ts'

/** Content-addressed private file; business ownership must be checked before reading it. */
export interface BlobRef { digest: string; byteLength: number; mime: string; storageRef: string; localSource?: LocalFileSource | undefined; remoteSource?: RemoteImageSource | undefined }
/** Pinned original path and a reproducible, memory-only representation. */
export interface LocalFileSource { path: string; digest: string; byteLength: number; mime: string; representation: 'original' | 'normalized' | 'preview'; maxDimension: number; processorVersion: string }
/** Normalized pixels; orientation records the transformation from the original file. */
export interface ImageFile { blob: BlobRef; width: number; height: number; sourceOrientation: number; processorVersion: string; colorSpace: 'srgb' }
/** Original bytes remain unchanged; normalized and preview blobs are separate versions. */
export interface ImportedFiles { originalBlob: BlobRef; normalized: ImageFile; preview: ImageFile }
/** All deployment-varying import and storage limits are supplied at construction. */
export interface MediaLimits { maxFileBytes: number; maxPixels: number; maxDimension: number; previewMaxDimension: number; maxStorageBytes: number }
/** An immutable derivative with its reproducible processing recipe. */
export interface CropFile extends ImageFile {
  requestedRect: NormalizedRect
  effectivePixelRect: PixelRect
  processing: { algorithm: string; parentDigest: string; recipeDigest: string; encoding: string; targetWidth: number; targetHeight: number }
}

function digest(bytes: Uint8Array): string { return createHash('sha256').update(bytes).digest('hex') }
function storageRef(hash: string): string { return `blobs/${hash.slice(0, 2)}/${hash}` }
/** Identify supported raster bytes independently of remote Content-Type headers.
 * @param bytes Original response bytes. @returns JPEG, PNG or WebP MIME type; other signatures are rejected.
 */
export function rasterMime(bytes: Uint8Array): string {
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg'
  if (Buffer.from(bytes.subarray(0, 8)).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) return 'image/png'
  if (Buffer.from(bytes.subarray(0, 4)).toString('ascii') === 'RIFF' && Buffer.from(bytes.subarray(8, 12)).toString('ascii') === 'WEBP') return 'image/webp'
  throw invalidInput('Only JPEG, PNG and static WebP images are supported.')
}

function rejectAnimation(bytes: Buffer, mime: string): void {
  // libpng 可能只解第一帧，因此在解码前拒绝 APNG 的动画控制块。
  if (mime === 'image/png') {
    for (let offset = 8; offset + 12 <= bytes.length;) {
      const length = bytes.readUInt32BE(offset)
      if (length > bytes.length - offset - 12) throw invalidInput('The PNG chunk data is incomplete.')
      const type = bytes.toString('ascii', offset + 4, offset + 8)
      if (type === 'acTL') throw invalidInput('Animated images are not supported.')
      if (type === 'IEND') break
      offset += length + 12
    }
  }
}

/** Stores immutable digest blobs; delivery requires domain ownership or profile-owner storage authorization.
 * Failed imports can leave private, unreferenced blobs; callers never publish their references.
 */
export class AssetFiles {
  private rootValue: string
  /** Current active image directory; task image references remain relative. */
  get root(): string { return this.rootValue }
  private readonly readers = new Set<Promise<Buffer>>()
  private switchingDirectory: Promise<void> | undefined
  readonly processorVersion = `sharp-${sharp.versions.sharp}/vips-${sharp.versions.vips}/visual-normalize-v1`
  private writing: Promise<void> = Promise.resolve()
  private localReading: Promise<void> = Promise.resolve()
  private readonly localCache = new Map<string, Buffer>()
  private localCacheBytes = 0
  private inventoryCache: { root: string; at: number; files: StorageInventoryEntry[] } | undefined
  private static readonly INVENTORY_CACHE_TTL_MS = 15_000

  /** Clear the short-lived storage inventory cache after writes, deletes, or directory cutovers. */
  invalidateInventoryCache(): void {
    this.inventoryCache = undefined
  }

  private async readInventory(fresh: boolean): Promise<StorageInventoryEntry[]> {
    const now = Date.now()
    if (!fresh && this.inventoryCache && this.inventoryCache.root === this.rootValue && now - this.inventoryCache.at < AssetFiles.INVENTORY_CACHE_TTL_MS) {
      return this.inventoryCache.files
    }
    const files = await imageStorageInventory(this.rootValue)
    this.inventoryCache = { root: this.rootValue, at: Date.now(), files }
    return files
  }

  constructor(root: string, readonly limits: MediaLimits) {
    if (!root.trim()) throw invalidInput('A private media directory is required.')
    this.rootValue = resolve(root)
    if (!Object.values(limits).every(n => Number.isSafeInteger(n) && n > 0)) throw invalidInput('Media limits must be positive integers.')
  }

  /** Preview private files, or remove only the confirmed unreferenced digest files while the Host excludes active work.
   * @param retained Storage references from every committed record and receipt, including hidden history.
   * @param expectedRevision Human-confirmed preview; absence performs no deletion.
   * @param remove Explicitly confirmed image ids or all image blobs; absence protects referenced files.
   * @param excluded Image ids deselected from a whole-library selection.
   * @returns Aggregate usage and the exact amount removed; paths and record contents remain private.
   */
  maintainStorage(retained: ReadonlySet<string>, expectedRevision?: string, remove?: readonly string[] | 'all', excluded?: ReadonlySet<string>, options?: { fresh?: boolean }) {
    const work = this.writing.then(async () => {
      const inventory = async (fresh: boolean) => {
        const files = await this.readInventory(fresh)
        const unused = files.filter(file => isImageStorageBlob(file.ref) && !retained.has(file.ref))
        const usedBytes = files.reduce((total, file) => total + file.bytes, 0), reclaimableBytes = unused.reduce((total, file) => total + file.bytes, 0)
        return { revision: digest(Buffer.from(JSON.stringify({ files, retained: [...retained].sort() }))), usedBytes, limitBytes: this.limits.maxStorageBytes, retainedBytes: usedBytes - reclaimableBytes, reclaimableBytes, reclaimableFiles: unused.length, unused, files }
      }
      const mutating = expectedRevision !== undefined
      const preview = await inventory(mutating || options?.fresh === true)
      if (expectedRevision !== undefined && preview.revision !== expectedRevision) throw new MediaError('revision-conflict', 'image-storage', false, 'Image storage changed after the preview.', 'Refresh the storage preview before cleaning.')
      if (expectedRevision === undefined) { const { unused, files, ...view } = preview; return view }
      const selected = remove === undefined ? preview.unused : preview.files.filter(file => isImageStorageBlob(file.ref) && (remove === 'all' ? !excluded?.has(file.ref.slice(9)) : remove.includes(file.ref.slice(9))))
      if (remove !== undefined && remove !== 'all' && selected.length !== new Set(remove).size) throw new MediaError('revision-conflict', 'image-storage', false, 'The selected images are no longer in this storage inventory.', 'Refresh storage before deleting images.')
      this.invalidateInventoryCache()
      for (const file of selected) {
        await this.privateDirectories(file.ref.slice(9), false)
        const path = join(this.root, file.ref)
        const stat = await lstat(path)
        if (!stat.isFile() || stat.isSymbolicLink() || stat.size !== file.bytes || stat.mtimeMs !== file.mtime || stat.ino !== file.inode || stat.dev !== file.device) throw this.unavailable()
        await unlink(path)
      }
      const { unused, files, ...view } = await inventory(true)
      return { ...view, freedBytes: selected.reduce((sum, file) => sum + file.bytes, 0), freedFiles: selected.length }
    })
    this.writing = work.then(() => {}, () => {})
    return work
  }

  /** Inspect storage usage and image blob entries in a single pass for catalog browsing.
   * @param retained Storage references from every committed record and receipt.
   * @param options Pass `{ fresh: true }` to bypass the short-lived read cache.
   * @returns Aggregate usage revision and blob file entries without scanning the directory twice.
   */
  inspectStorage(retained: ReadonlySet<string>, options?: { fresh?: boolean }) {
    const work = this.writing.then(async () => {
      const files = await this.readInventory(options?.fresh === true)
      const blobs = files.filter(file => isImageStorageBlob(file.ref))
      const unused = blobs.filter(file => !retained.has(file.ref))
      const usedBytes = files.reduce((total, file) => total + file.bytes, 0), reclaimableBytes = unused.reduce((total, file) => total + file.bytes, 0)
      return {
        revision: digest(Buffer.from(JSON.stringify({ files, retained: [...retained].sort() }))),
        usedBytes,
        limitBytes: this.limits.maxStorageBytes,
        retainedBytes: usedBytes - reclaimableBytes,
        reclaimableBytes,
        reclaimableFiles: unused.length,
        blobs,
      }
    })
    this.writing = work.then(() => {}, () => {})
    return work
  }

  /** @returns Regular image blobs in the configured image directory; no task or owner files. */
  async storageFiles() { return (await this.readInventory(false)).filter(file => isImageStorageBlob(file.ref)) }

  /** Read a profile-owner-selected digest file, including saved images no longer referenced by a task.
   * @param id Validated image-storage digest, never a filesystem path.
   * @param thumbnail Whether to return a bounded WebP preview instead of the saved raster.
   * @param signal Request cancellation.
   * @returns Verified raster bytes and MIME type; no file or directory is changed.
   */
  async storageImage(id: ImageStorageFileId, thumbnail: boolean, signal: AbortSignal) {
    const ref = storageRef(id), stat = await lstat(join(this.root, ref))
    const blob = { digest: id, storageRef: ref, byteLength: stat.size, mime: '' }
    const bytes = thumbnail ? await this.thumbnail(blob, signal) : await this.read(blob, signal)
    return { bytes, mime: rasterMime(bytes) }
  }

  /** Drain old-directory readers and writes, durably publish the selected root, then release reads against the new root.
   * @param directory Verified complete destination. @param commit Persistent location switch; failure leaves the current root active.
   * @returns Completion after the root changes; new readers wait only during this short cutover.
   */
  activateStorageDirectory(directory: string, commit: () => Promise<void>): Promise<void> {
    const work = this.writing.then(async () => {
      const gate = Promise.withResolvers<void>()
      this.switchingDirectory = gate.promise
      try {
        await Promise.allSettled([...this.readers])
        await commit()
        this.rootValue = directory
        this.invalidateInventoryCache()
      } finally { this.switchingDirectory = undefined; gate.resolve() }
    })
    this.writing = work.then(() => {}, () => {})
    return work
  }

  /** Verify and copy supported bytes, then normalize EXIF orientation and generate a preview.
   * @param input Authorized upload bytes; input is copied before asynchronous work.
   * @param declaredMime Optional HTTP/upload MIME; absent uses verified magic and decoder format.
   * @param signal Optional cancellation; absent allows completion.
   * @param kind Internal rendered rasters use storage, pixel and dimension bounds; external files retain the import byte limit.
   * @returns Immutable original, normalized and preview references; no domain metadata is committed.
   */
  async importBytes(input: Uint8Array, declaredMime?: string, signal?: AbortSignal, kind: 'external' | 'rendered' = 'external'): Promise<ImportedFiles> {
    try {
      const { bytes, mime, metadata } = await this.checkedRaster(input, declaredMime, signal, kind === 'rendered' ? this.limits.maxStorageBytes : this.limits.maxFileBytes)
      const sourceOrientation = metadata.orientation ?? 1
      const normalized = await sharp(bytes, { limitInputPixels: this.limits.maxPixels }).autoOrient().toColourspace('srgb').png().toBuffer({ resolveWithObject: true })
      const preview = await sharp(normalized.data, { limitInputPixels: this.limits.maxPixels }).resize({ width: this.limits.previewMaxDimension, height: this.limits.previewMaxDimension, fit: 'inside', withoutEnlargement: true }).webp({ lossless: true }).toBuffer({ resolveWithObject: true })
      checkCancelled(signal)
      const [originalBlob, normalizedBlob, previewBlob] = await this.putBatch([
        { bytes, mime }, { bytes: normalized.data, mime: 'image/png' }, { bytes: preview.data, mime: 'image/webp' },
      ], signal)
      checkCancelled(signal)
      return {
        originalBlob: originalBlob!,
        normalized: { blob: normalizedBlob!, width: normalized.info.width, height: normalized.info.height, sourceOrientation, processorVersion: this.processorVersion, colorSpace: 'srgb' },
        preview: { blob: previewBlob!, width: preview.info.width, height: preview.info.height, sourceOrientation, processorVersion: this.processorVersion, colorSpace: 'srgb' },
      }
    } catch (error) {
      if (error instanceof MediaError) throw error
      throw invalidInput('The image could not be decoded safely.')
    }
  }

  /** Verify and store one bounded preview copy for sourcing review.
   * @param input Downloaded preview bytes; input is copied before asynchronous work.
   * @param declaredMime Optional HTTP MIME; absent uses verified magic and decoder format.
   * @param signal Optional cancellation; absent allows completion.
   * @returns One immutable file shared by the original, normalized and preview references. Pixels stay in their source encoding whenever no EXIF rotation is required, so a review copy costs the downloaded bytes instead of a lossless PNG expansion.
   */
  async importPreviewBytes(input: Uint8Array, declaredMime?: string, signal?: AbortSignal): Promise<ImportedFiles> {
    try {
      const { bytes, mime, metadata } = await this.checkedRaster(input, declaredMime, signal)
      const sourceOrientation = metadata.orientation ?? 1, geometry = { sourceOrientation, processorVersion: this.processorVersion, colorSpace: 'srgb' as const }
      if (sourceOrientation === 1) {
        const blob = await this.put(bytes, mime, signal)
        return { originalBlob: blob, normalized: { blob, width: metadata.width!, height: metadata.height!, ...geometry }, preview: { blob, width: metadata.width!, height: metadata.height!, ...geometry } }
      }
      const oriented = await sharp(bytes, { limitInputPixels: this.limits.maxPixels }).autoOrient().toColourspace('srgb').toFormat(mime === 'image/jpeg' ? 'jpeg' : mime === 'image/webp' ? 'webp' : 'png').toBuffer({ resolveWithObject: true })
      checkCancelled(signal)
      const [originalBlob, orientedBlob] = await this.putBatch([{ bytes, mime }, { bytes: oriented.data, mime }], signal)
      checkCancelled(signal)
      const orientedGeometry = { ...geometry }
      return { originalBlob: originalBlob!, normalized: { blob: orientedBlob!, width: oriented.info.width, height: oriented.info.height, ...orientedGeometry }, preview: { blob: orientedBlob!, width: oriented.info.width, height: oriented.info.height, ...orientedGeometry } }
    } catch (error) {
      if (error instanceof MediaError) throw error
      throw invalidInput('The preview image could not be decoded safely.')
    }
  }

  /** Save only the preview bytes supplied to review and identify their exact oriented display pixels.
   * @param input Downloaded preview bytes.
   * @param declaredMime Optional server MIME checked against the decoder.
   * @param signal Optional cancellation of decoding or storage.
   * @returns The private preview and a dimension-sensitive digest of its unscaled RGBA pixels.
   */
  async savePreviewEvidence(input: Uint8Array, declaredMime?: string, signal?: AbortSignal): Promise<{ blob: BlobRef; pixelDigest: string }> {
    try {
      const { bytes, mime, metadata } = await this.checkedRaster(input, declaredMime, signal)
      const wide = metadata.depth === 'ushort'
      const { data, info } = await sharp(bytes, { limitInputPixels: this.limits.maxPixels }).autoOrient().toColourspace(wide ? 'rgb16' : 'srgb').ensureAlpha().raw({ depth: wide ? 'ushort' : 'uchar' }).toBuffer({ resolveWithObject: true })
      checkCancelled(signal)
      const pixelDigest = createHash('sha256').update(`${wide ? 'rgba16' : 'rgba'}-v1:${info.width}x${info.height}:`).update(data).digest('hex')
      return { blob: await this.put(bytes, mime, signal), pixelDigest }
    } catch (error) {
      if (error instanceof MediaError) throw error
      throw invalidInput('The preview image could not be decoded safely.')
    }
  }

  private async checkedRaster(input: Uint8Array, declaredMime: string | undefined, signal: AbortSignal | undefined, maxBytes = this.limits.maxFileBytes) {
    checkCancelled(signal)
    if (input.byteLength === 0 || input.byteLength > maxBytes) throw invalidInput('Image bytes exceed the configured import limit.')
    const bytes = Buffer.from(input), mime = rasterMime(bytes)
    rejectAnimation(bytes, mime)
    if (declaredMime !== undefined && declaredMime.split(';')[0]?.trim().toLowerCase() !== mime) throw invalidInput('The declared image MIME does not match its bytes.')
    const metadata = await sharp(bytes, { limitInputPixels: this.limits.maxPixels, animated: true }).metadata()
    const expected = mime === 'image/jpeg' ? 'jpeg' : mime === 'image/png' ? 'png' : 'webp'
    if (metadata.format !== expected || (metadata.pages !== undefined && metadata.pages !== 1)) throw invalidInput('Animated or mismatched image data is not supported.')
    if (metadata.width === undefined || metadata.height === undefined || metadata.width > this.limits.maxDimension || metadata.height > this.limits.maxDimension
      || metadata.width * metadata.height > this.limits.maxPixels) throw invalidInput('Decoded image dimensions exceed the configured limit.')
    return { bytes, mime, metadata }
  }

  /** Copy an already authorized local file; later edits to that file cannot affect the import.
   * @param path Host-authorized file selection; this method does not authorize arbitrary user paths.
   * @param signal Optional cancellation; absent allows completion.
   * @returns The same immutable files as byte import.
   */
  async importFile(path: string, signal?: AbortSignal): Promise<ImportedFiles> {
    checkCancelled(signal)
    const file = await open(path, constants.O_RDONLY).catch((error: unknown) => {
      // 文件选择可能已失效；跨接口只返回安全诊断，不携带用户路径。
      if (error instanceof Error) throw new MediaError('reference-unavailable', 'import', false, 'The selected image file is no longer readable.', 'Select an accessible image file again.')
      throw new MediaError('reference-unavailable', 'import', false, 'The selected image file is no longer readable.', 'Select an accessible image file again.')
    })
    try {
      const stat = await file.stat()
      if (!stat.isFile() || stat.size <= 0 || stat.size > this.limits.maxFileBytes) throw invalidInput('The selected file exceeds the configured import limit.')
      const bytes = Buffer.alloc(stat.size + 1)
      let read = 0
      while (read < bytes.length) {
        checkCancelled(signal)
        const part = await file.read(bytes, read, bytes.length - read, read)
        if (part.bytesRead === 0) break
        read += part.bytesRead
      }
      if (read !== stat.size) throw invalidInput('The selected file changed during import.')
      return await this.importBytes(bytes.subarray(0, read), undefined, signal)
    } finally { await file.close() }
  }

  /** Register an original path without copying image bytes into plugin storage.
   * @param path Explicit human-selected absolute file path. @param signal Registration lifetime.
   * @returns Pinned source and virtual preview/analysis images regenerated in memory from that source.
   */
  async referenceFile(path: string, signal?: AbortSignal): Promise<ImportedFiles> {
    if (!isAbsolute(path)) throw invalidInput('Choose an absolute local image path.')
    try {
      const canonical = await realpath(path)
      if ((await lstat(path)).isSymbolicLink()) throw this.unavailable()
      const bytes = await this.localOriginal(canonical, signal)
      const mime = rasterMime(bytes); rejectAnimation(bytes, mime)
      const metadata = await sharp(bytes, { limitInputPixels: this.limits.maxPixels, animated: true }).metadata()
      if (!metadata.width || !metadata.height || metadata.width > this.limits.maxDimension || metadata.height > this.limits.maxDimension || (metadata.pages ?? 1) !== 1) throw invalidInput('The local image dimensions or format are unsupported.')
      const processorVersion = `${this.processorVersion}/path-reference-v1`
      const source = { path: canonical, digest: digest(bytes), byteLength: bytes.length, mime, maxDimension: this.limits.previewMaxDimension, processorVersion }
      const normalized = await this.renderLocal(bytes, { ...source, representation: 'normalized' })
      const preview = await this.renderLocal(bytes, { ...source, representation: 'preview' })
      const normalizedInfo = await sharp(normalized).metadata(), previewInfo = await sharp(preview).metadata()
      const blob = (content: Buffer, mime: string, representation: LocalFileSource['representation']): BlobRef => ({ digest: digest(content), byteLength: content.length, mime, storageRef: `local-files/${digest(content)}`, localSource: { ...source, representation } })
      checkCancelled(signal)
      return { originalBlob: blob(bytes, mime, 'original'),
        normalized: { blob: blob(normalized, 'image/png', 'normalized'), width: normalizedInfo.width!, height: normalizedInfo.height!, sourceOrientation: metadata.orientation ?? 1, processorVersion, colorSpace: 'srgb' },
        preview: { blob: blob(preview, 'image/webp', 'preview'), width: previewInfo.width!, height: previewInfo.height!, sourceOrientation: metadata.orientation ?? 1, processorVersion, colorSpace: 'srgb' } }
    } catch (error) { if (error instanceof MediaError) throw error; throw this.unavailable() }
  }

  private async localOriginal(path: string, signal?: AbortSignal): Promise<Buffer> {
    checkCancelled(signal)
    if (!isAbsolute(path) || (await lstat(path)).isSymbolicLink() || await realpath(path) !== path) throw this.unavailable()
    const file = await open(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0))
    try {
      const stat = await file.stat()
      if (!stat.isFile() || !stat.size || stat.size > this.limits.maxFileBytes) throw invalidInput('The local image exceeds the configured file limit.')
      const bytes = Buffer.alloc(stat.size + 1)
      let offset = 0
      while (offset < bytes.length) { checkCancelled(signal); const part = await file.read(bytes, offset, bytes.length - offset, offset); if (!part.bytesRead) break; offset += part.bytesRead }
      if (offset !== stat.size) throw this.unavailable()
      return bytes.subarray(0, offset)
    } finally { await file.close() }
  }

  private async renderLocal(bytes: Buffer, source: LocalFileSource): Promise<Buffer> {
    if (source.representation === 'original') return bytes
    if (source.processorVersion !== `${this.processorVersion}/path-reference-v1` || source.maxDimension > this.limits.maxDimension) throw this.unavailable()
    const pipeline = sharp(bytes, { limitInputPixels: this.limits.maxPixels }).autoOrient().toColourspace('srgb').resize({ width: source.maxDimension, height: source.maxDimension, fit: 'inside', withoutEnlargement: true })
    return await (source.representation === 'normalized' ? pipeline.png() : pipeline.webp({ lossless: true })).toBuffer()
  }

  private async readLocal(blob: BlobRef, source: LocalFileSource, signal?: AbortSignal): Promise<Buffer> {
    // 原图每次都校验；有界内存缓存只避免重复编码，不允许变更后的原图复用旧结果。
    const work = this.localReading.then(async () => {
      const original = await this.localOriginal(source.path, signal)
      if (original.length !== source.byteLength || digest(original) !== source.digest || rasterMime(original) !== source.mime || blob.storageRef !== `local-files/${blob.digest}`) throw this.unavailable()
      let pixels = this.localCache.get(blob.digest)
      if (pixels) { this.localCache.delete(blob.digest); this.localCache.set(blob.digest, pixels) }
      else {
        pixels = await this.renderLocal(original, source)
        if (pixels.length !== blob.byteLength || digest(pixels) !== blob.digest) throw this.unavailable()
        if (source.representation !== 'original' && pixels.length <= this.limits.maxFileBytes) {
          while (this.localCacheBytes + pixels.length > this.limits.maxFileBytes) { const first = this.localCache.entries().next().value; if (!first) break; this.localCache.delete(first[0]); this.localCacheBytes -= first[1].length }
          this.localCache.set(blob.digest, pixels); this.localCacheBytes += pixels.length
        }
      }
      checkCancelled(signal)
      return Buffer.from(pixels)
    })
    this.localReading = work.then(() => {}, () => {})
    try { return await work } catch (error) { if (error instanceof MediaError) throw error; throw this.unavailable() }
  }

  /** Derive a bounded preview without changing original bytes or committed image history.
   * @param blob Authorized local raster reference.
   * @param signal Optional cancellation.
   * @returns EXIF-corrected WebP pixels within the configured preview dimension.
   */
  async thumbnail(blob: BlobRef, signal?: AbortSignal): Promise<Buffer> {
    const bytes = await this.read(blob, signal)
    const preview = await sharp(bytes, { limitInputPixels: this.limits.maxPixels }).autoOrient().toColourspace('srgb').resize({ width: this.limits.previewMaxDimension, height: this.limits.previewMaxDimension, fit: 'inside', withoutEnlargement: true }).webp({ lossless: true }).toBuffer()
    checkCancelled(signal)
    return preview
  }

  /** Prepare a compact JPEG for an explicit visual search upload.
   * @param blob Authorized image bytes to resize.
   * @param signal Caller cancellation, checked after image processing.
   * @returns EXIF-corrected JPEG bytes within 640 pixels on either edge.
   */
  async visualSearchImage(blob: BlobRef, signal?: AbortSignal): Promise<{ bytes: Buffer; mime: 'image/jpeg' }> {
    const bytes = await this.read(blob, signal)
    const preview = await sharp(bytes, { limitInputPixels: this.limits.maxPixels }).autoOrient().toColourspace('srgb').resize({ width: 640, height: 640, fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 82 }).toBuffer()
    checkCancelled(signal)
    return { bytes: preview, mime: 'image/jpeg' }
  }

  /** Read an authorized blob after checking the private path, byte count and SHA-256.
   * @param blob Reference from an authorized committed domain record.
   * @param signal Optional cancellation; absent allows completion.
   * @returns Verified bytes; missing, changed and escaped files all fail visibly.
   */
  async read(blob: BlobRef, signal?: AbortSignal): Promise<Buffer> {
    if (this.switchingDirectory) await this.switchingDirectory
    const work = this.readNow(blob, signal)
    this.readers.add(work)
    try { return await work } finally { this.readers.delete(work) }
  }
  private async readNow(blob: BlobRef, signal?: AbortSignal): Promise<Buffer> {
    checkCancelled(signal)
    if (remoteReferenceSource(blob)) throw new MediaError('reference-unavailable', 'media', false, 'This remote reference has no verified local pixel bytes.', 'Use it as a URL reference for visual analysis; pixel cropping and byte exports require an explicit byte import.')
    if (blob.localSource) return await this.readLocal(blob, blob.localSource, signal)
    if (!/^[a-f0-9]{64}$/.test(blob.digest) || blob.storageRef !== storageRef(blob.digest)
      || !Number.isSafeInteger(blob.byteLength) || blob.byteLength <= 0 || blob.byteLength > this.limits.maxStorageBytes) throw this.unavailable()
    try {
      await this.privateDirectories(blob.digest, false)
      const root = await realpath(this.root)
      if ((await lstat(join(this.root, blob.storageRef))).isSymbolicLink()) throw this.unavailable()
      const path = await realpath(join(this.root, blob.storageRef))
      const rel = relative(root, path)
      if (rel === '..' || rel.startsWith(`..${sep}`) || isAbsolute(rel)) throw this.unavailable()
      const file = await open(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0))
      try {
        const stat = await file.stat()
        if (!stat.isFile() || stat.size !== blob.byteLength) throw this.unavailable()
        const bytes = Buffer.alloc(blob.byteLength + 1)
        let read = 0
        while (read < bytes.length) {
          checkCancelled(signal)
          const part = await file.read(bytes, read, bytes.length - read, read)
          if (part.bytesRead === 0) break
          read += part.bytesRead
        }
        if (read !== blob.byteLength || digest(bytes.subarray(0, read)) !== blob.digest) throw this.unavailable()
        return bytes.subarray(0, read)
      } finally { await file.close() }
    } catch (error) {
      if (error instanceof MediaError) throw error
      throw this.unavailable()
    }
  }

  /** @param blob Authorized image reference. @param signal Verification lifetime. @returns Descriptor validity, or byte integrity for local images. */
  async verifyReference(blob: BlobRef, signal?: AbortSignal): Promise<void> {
    checkCancelled(signal)
    if (!remoteReferenceSource(blob)) await this.read(blob, signal)
  }

  /** Generate an exact-size crop from the normalized parent without enlargement.
   * @param parent Authorized normalized parent blob.
   * @param source Expected oriented dimensions, checked against the stored bytes.
   * @param rect Normalized proposal, never clamped.
   * @param usage Reduced ratio and exact output dimensions; optional acceptedFormats picks its first supported encoding, absent uses PNG.
   * @param signal Optional cancellation; absent allows completion.
   * @returns A new immutable file and the actual extraction recipe; parent bytes remain intact.
   */
  async crop(parent: BlobRef, source: ImageGeometry, rect: unknown, usage: CropUsage & { acceptedFormats?: readonly string[] }, signal?: AbortSignal): Promise<CropFile> {
    const geometry = resolveCrop(rect, source, usage)
    const bytes = await this.read(parent, signal)
    const metadata = await sharp(bytes, { limitInputPixels: this.limits.maxPixels }).metadata()
    if (metadata.width !== source.width || metadata.height !== source.height || (metadata.orientation !== undefined && metadata.orientation !== 1)) throw invalidInput('Crop coordinates do not match a normalized parent image.')
    const format = usage.acceptedFormats === undefined ? 'image/png' : usage.acceptedFormats.find(f => ['image/png', 'image/jpeg', 'image/webp', 'png', 'jpeg', 'webp'].includes(f))
    if (format === undefined) throw invalidInput('The usage has no supported output image format.')
    let pipeline = sharp(bytes, { limitInputPixels: this.limits.maxPixels }).extract(geometry.effectivePixelRect).resize(usage.targetWidth, usage.targetHeight, { fit: 'fill', withoutEnlargement: true }).toColourspace('srgb')
    const mime = format.includes('jpeg') ? 'image/jpeg' : format.includes('webp') ? 'image/webp' : 'image/png'
    pipeline = mime === 'image/jpeg' ? pipeline.jpeg() : mime === 'image/webp' ? pipeline.webp({ lossless: true }) : pipeline.png()
    const result = await pipeline.toBuffer({ resolveWithObject: true })
    checkCancelled(signal)
    if (result.info.width !== usage.targetWidth || result.info.height !== usage.targetHeight) throw invalidInput('The image processor did not produce the exact required output pixels.')
    const recipe = { algorithm: geometry.algorithm, parentDigest: parent.digest, requestedRect: geometry.requestedRect, effectivePixelRect: geometry.effectivePixelRect, encoding: mime, targetWidth: usage.targetWidth, targetHeight: usage.targetHeight, processorVersion: this.processorVersion }
    const blob = await this.put(result.data, mime, signal)
    return { blob, width: result.info.width, height: result.info.height, sourceOrientation: 1, processorVersion: this.processorVersion, colorSpace: 'srgb', requestedRect: geometry.requestedRect, effectivePixelRect: geometry.effectivePixelRect, processing: { ...recipe, recipeDigest: digest(Buffer.from(JSON.stringify(recipe))) } }
  }

  private unavailable(): MediaError { return new MediaError('reference-unavailable', 'media', false, 'Stored image bytes are missing or have changed.', 'Restore the recorded image or import it as a new asset.') }

  private async privateDirectories(hash: string, create: boolean): Promise<void> {
    if (create) await mkdir(this.root, { recursive: true, mode: 0o700 })
    if ((await lstat(this.root)).isSymbolicLink()) throw this.unavailable()
    const root = await realpath(this.root)
    for (const path of [join(this.root, 'blobs'), join(this.root, 'blobs', hash.slice(0, 2))]) {
      if (create) {
        try { await mkdir(path, { mode: 0o700 }) } catch (error) {
          if (!(error instanceof Error && 'code' in error && error.code === 'EEXIST')) throw error
        }
      }
      const stat = await lstat(path)
      const rel = relative(root, await realpath(path))
      if (!stat.isDirectory() || stat.isSymbolicLink() || rel === '..' || rel.startsWith(`..${sep}`) || isAbsolute(rel)) throw this.unavailable()
    }
  }

  private async storedBytes(directory: string): Promise<number> {
    const sizes = await Promise.all((await readdir(directory, { withFileTypes: true })).map(async entry => {
      const path = join(directory, entry.name)
      if (entry.isSymbolicLink()) throw this.unavailable()
      return entry.isDirectory() ? this.storedBytes(path) : entry.isFile() ? (await lstat(path)).size : 0
    }))
    return sizes.reduce((total, size) => total + size, 0)
  }

  private async put(bytes: Buffer, mime: string, signal?: AbortSignal): Promise<BlobRef> {
    return (await this.putBatch([{ bytes, mime }], signal))[0]!
  }

  private async putBatch(inputs: readonly { bytes: Buffer; mime: string }[], signal?: AbortSignal): Promise<BlobRef[]> {
    const blobs = inputs.map(({ bytes, mime }) => {
      const hash = digest(bytes)
      return { digest: hash, byteLength: bytes.length, mime, storageRef: storageRef(hash) }
    })
    const write = this.writing.then(async () => {
      // Capacity belongs to this writer interval; the next operation observes external file changes afresh.
      let usedBytes: number | undefined
      for (const [index, { bytes }] of inputs.entries()) {
        const blob = blobs[index]!
        checkCancelled(signal)
        await this.privateDirectories(blob.digest, true)
        const path = join(this.root, blob.storageRef)
        try { await lstat(path); await this.read(blob, signal); continue } catch (error) {
          if (!(error instanceof Error && 'code' in error && error.code === 'ENOENT')) throw error
        }
        usedBytes ??= await this.storedBytes(this.root)
        if (usedBytes + bytes.length > this.limits.maxStorageBytes) throw new MediaError('budget-exhausted', 'media', false, 'The private media storage limit is exhausted.', 'Increase the storage limit or choose a smaller import.')
        const temporary = join(this.root, `.tmp-${randomUUID()}`)
        const file = await open(temporary, 'wx', 0o600)
        try {
          await file.writeFile(bytes)
          await file.sync()
        } finally { await file.close() }
        try {
          checkCancelled(signal)
          // 硬链接只在完整写入后发布，且不能覆盖同摘要的既有文件。
          await link(temporary, path)
          this.invalidateInventoryCache()
          usedBytes += bytes.length
        } finally { await unlink(temporary) }
      }
    })
    this.writing = write.catch((_error: unknown) => { /* Subsequent independent imports may proceed; this caller still receives its error. */ })
    try { await write } catch (error) {
      if (error instanceof MediaError) throw error
      throw new MediaError('storage-commit-failed', 'media', false, 'The private image file could not be committed.', 'Check storage permissions and free space, then retry the operation.')
    }
    return blobs
  }
}
