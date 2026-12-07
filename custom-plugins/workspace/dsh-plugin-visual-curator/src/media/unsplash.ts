/** Unsplash Web API adapter, derived from the supplied client's read operations and live response probes. */
import { createHash } from 'node:crypto'
import * as z from 'zod'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { GalleryCollection, GalleryCollectionId, GalleryPage, GalleryPhoto, GalleryPhotoId, GalleryPhotoScope } from '../shared/gallery.ts'
import type { ImageSourceProvider, SourceItem, SourcePage, SourceQuery } from './source.ts'
import type { RequestBounds } from './network.ts'
import { invalidInput, MediaError } from './errors.ts'

/** All transport requests are relative to the fixed Unsplash Web API origin or a validated S3 visual-search upload target. */
export interface UnsplashTransport {
  request(path: string, params: Readonly<Record<string, string | number>>, bounds: RequestBounds): Promise<unknown>
  postJson?(path: string, body: Readonly<Record<string, string>>, bounds: RequestBounds): Promise<unknown>
  uploadPresigned?(url: string, fields: Readonly<Record<string, string>>, file: { bytes: Uint8Array; mime: string; filename: string }, bounds: RequestBounds): Promise<string>
}

type VisualSearchStep = 'upload-grant' | 's3-upload' | 'create-session' | 'fetch-results'

function visualSearchProtocolError(message: string): MediaError {
  return new MediaError('source-protocol-error', 'gallery', false, message, 'Refresh this gallery listing and retry.')
}

async function wrapVisualSearchStep<T>(step: VisualSearchStep, run: () => Promise<T>): Promise<T> {
  try { return await run() }
  catch (error) {
    const prefix = `[visual-search:${step}] `
    const failure = error instanceof MediaError ? error : visualSearchProtocolError('Unsplash returned an unexpected visual search response.')
    if (failure.safeMessage.startsWith(prefix)) throw failure
    throw new MediaError(failure.code, failure.stage, failure.retryable, `${prefix}${failure.safeMessage}`, failure.suggestedAction)
  }
}

const identity = z.string().regex(/^[A-Za-z0-9_-]{1,128}$/)
const urls = z.object({ small: z.string(), regular: z.string().optional(), full: z.string().optional(), raw: z.string().optional() })
const photoSchema = z.object({ id: identity, width: z.number().int().positive(), height: z.number().int().positive(), urls,
  alt_description: z.string().nullish(), description: z.string().nullish(), premium: z.boolean().optional(), plus: z.boolean().optional(),
  promoted_at: z.string().nullish(), likes: z.number().int().nonnegative().optional(),
  user: z.object({ name: z.string().nullish(), username: identity }).optional() })
const collectionSchema = z.object({ id: identity, title: z.string(), description: z.string().nullish(), private: z.boolean().default(false), total_photos: z.number().int().nonnegative(), cover_photo: z.object({ urls }).nullish() })
const cursorSchema = z.strictObject({ v: z.literal(1), key: z.string(), page: z.number().int().positive(), offset: z.number().int().nonnegative(), digest: z.string().optional(), seen: z.number().int().nonnegative().optional(), priorDigest: z.string().optional() })
const hash = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex')
const encode = (value: z.infer<typeof cursorSchema>) => Buffer.from(JSON.stringify(value)).toString('base64url')
const failure = (continuation = false) => new MediaError(continuation ? 'source-continuation-invalid' : 'source-protocol-error', 'gallery', false, continuation ? 'The saved gallery continuation changed; restart this listing.' : 'The gallery returned unsupported image or collection data.', 'Refresh this gallery listing and retry.')

/** @param raw Cookie header or Netscape cookie-file content. @returns A single validated Cookie header; values never appear in failures. */
export function normalizeCookie(raw: string): string {
  const pairs: [string, string][] = []
  if (raw.includes('\t')) {
    for (const line of raw.split(/\r?\n/)) {
      if (!line.trim() || line.startsWith('#') && !line.startsWith('#HttpOnly_')) continue
      const fields = line.replace(/^#HttpOnly_/, '').split('\t')
      if (fields.length !== 7 || !/^\.?unsplash\.com$/i.test(fields[0]!)) throw invalidInput('Use an Unsplash Cookie header or cookie file.')
      pairs.push([fields[5]!, fields[6]!])
    }
  } else {
    if (/[\r\n\0]/.test(raw)) throw invalidInput('The gallery session contains invalid header characters.')
    for (const part of raw.replace(/^Cookie:\s*/i, '').split(';')) {
      const separator = part.indexOf('=')
      if (separator < 1) { if (part.trim()) throw invalidInput('Use an Unsplash Cookie header or cookie file.'); continue }
      pairs.push([part.slice(0, separator).trim(), part.slice(separator + 1).trim()])
    }
  }
  if (!pairs.length || pairs.some(([name, value]) => !/^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/.test(name) || !value || /[\x00-\x20\x7f;]/.test(value))) throw invalidInput('The gallery session contains invalid cookies.')
  return [...new Map(pairs)].map(([name, value]) => `${name}=${value}`).join('; ')
}

/** @param raw Public image URL returned by Unsplash. @returns Approved transient location. */
export function unsplashMediaUrl(raw: string): string {
  const url = new URL(raw)
  if (url.protocol !== 'https:' || !['images.unsplash.com', 'plus.unsplash.com'].includes(url.hostname) || url.port || url.username || url.password || url.hash) throw failure()
  return url.href
}

/** Validate only the first-party signed delivery format observed in authenticated download grants.
 * @param raw Service-issued location. @returns An unmodified signed location; general gallery previews never use this parser.
 */
export function unsplashDeliveryUrl(raw: string): URL {
  let url: URL
  try { url = new URL(raw) } catch { throw failure() }
  const signature = url.searchParams.getAll('s'), expires = url.searchParams.getAll('expires')
  if (url.origin !== 'https://delivery.unsplash.com' || url.username || url.password || url.hash || !/^\/premium_photo-[A-Za-z0-9-]+$/.test(url.pathname)
    || signature.length !== 1 || !/^[a-f0-9]{32}$/i.test(signature[0]!) || expires.length !== 1 || !/^\d+$/.test(expires[0]!) || !Number.isSafeInteger(Number(expires[0])) || Number(expires[0]) * 1000 <= Date.now()) throw failure()
  return url
}

function photoView(raw: unknown): GalleryPhoto {
  const value = photoSchema.parse(raw), premium = value.premium === true || value.plus === true
  const regular = unsplashMediaUrl(value.urls.regular ?? value.urls.small)
  const original = value.urls.raw ?? value.urls.full
  return { id: brandString<GalleryPhotoId>(value.id), title: value.alt_description || value.description || value.id, width: value.width, height: value.height,
    thumbnailUrl: unsplashMediaUrl(value.urls.small), referenceUrl: regular, ...(!premium && original ? { originalUrl: unsplashMediaUrl(original) } : {}),
    pageUrl: `https://unsplash.com/photos/${encodeURIComponent(value.id)}`, photographer: value.user?.name ?? value.user?.username ?? '', photographerUrl: value.user ? `https://unsplash.com/@${encodeURIComponent(value.user.username)}` : 'https://unsplash.com', premium,
    ...(value.promoted_at ? { promoted: true } : {}), ...(value.likes !== undefined ? { likes: value.likes } : {}) }
}

/** Typed operations share one read transport; no API body or cookie jar is exposed to Client code. */
export class UnsplashApi {
  /** @param transport Host-owned, account-isolated request transport. */
  constructor(private readonly transport: UnsplashTransport) {}

  /** @param bounds One bounded account check. @returns Authenticated identity without email or session fields. */
  async me(bounds: RequestBounds): Promise<{ userId: string; username: string; name: string; totalCollections: number }> {
    const me = z.object({ id: identity, username: identity, name: z.string().nullish(), total_collections: z.number().int().nonnegative() }).parse(await this.transport.request('/me', {}, bounds))
    return { userId: me.id, username: me.username, name: me.name ?? me.username, totalCollections: me.total_collections }
  }

  /** @param username Verified account username. @param cursor Saved page offset. @param pageSize Client page size. @param bounds Request limits. @returns Owned folders, including private folders visible to that account. */
  async collections(username: string, cursor: string | null, pageSize: number, bounds: RequestBounds): Promise<GalleryPage<GalleryCollection>> {
    identity.parse(username)
    return this.page(`/users/${encodeURIComponent(username)}/collections`, {}, cursor, pageSize, bounds, raw => {
      const item = collectionSchema.parse(raw)
      return { id: brandString<GalleryCollectionId>(item.id), title: item.title, description: item.description ?? '', private: item.private, totalPhotos: item.total_photos, ...(item.cover_photo ? { coverUrl: unsplashMediaUrl(item.cover_photo.urls.small) } : {}) }
    })
  }

  /** @param scope Full-site search, visual search, related photos, ungrouped bookmarks or a named folder. @param cursor Saved page offset. @param pageSize Desired visible items. @param bounds Request limits. @returns Verified photo descriptors with exact continuations. */
  async photos(scope: GalleryPhotoScope, cursor: string | null, pageSize: number, bounds: RequestBounds): Promise<GalleryPage<GalleryPhoto>> {
    if (scope.kind === 'search' && (!scope.query.trim() || scope.query.length > 4096)) throw invalidInput('Enter a bounded image search query.')
    if (scope.kind === 'collection') identity.parse(scope.collectionId)
    if (scope.kind === 'related') identity.parse(scope.photoId)
    if (scope.kind === 'visual') identity.parse(scope.visualSearchId)
    const endpoint = scope.kind === 'bookmarks' ? '/me/bookmarks'
      : scope.kind === 'collection' ? `/collections/${encodeURIComponent(scope.collectionId)}/photos`
      : scope.kind === 'related' ? `/photos/${encodeURIComponent(scope.photoId)}/related`
      : scope.kind === 'visual' ? `/search/by_image/${encodeURIComponent(scope.visualSearchId)}`
      : '/search/photos'
    const params: Record<string, string | number> = scope.kind === 'search'
      ? { query: scope.query.trim(), ...(scope.orientation ? { orientation: scope.orientation } : {}), ...(scope.orderBy && scope.orderBy !== 'relevant' ? { order_by: scope.orderBy } : {}), ...(scope.plus ? { plus: scope.plus } : {}) }
      : {}
    return this.page(endpoint, params, cursor, pageSize, bounds, photoView)
  }

  /** Upload a resized reference thumbnail and open an Unsplash Visual Search session.
   * @param file Resized JPEG/PNG/WebP bytes and MIME type.
   * @param bounds Bounded request limits.
   * @returns Stable visual search UUID for GET `/search/by_image/<uuid>`.
   */
  async createVisualSearch(file: { bytes: Uint8Array; mime: string }, bounds: RequestBounds): Promise<string> {
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.mime) || file.bytes.byteLength === 0) throw invalidInput('Use a non-empty JPEG, PNG or WebP image for visual search.')
    if (!this.transport.postJson || !this.transport.uploadPresigned) throw new MediaError('capability-unavailable', 'gallery', false, 'The configured Unsplash transport does not support visual search uploads.', 'Use keyword search or update the transport.')
    const { postJson, uploadPresigned } = this.transport
    const grant = await wrapVisualSearchStep('upload-grant', async () => {
      const result = z.object({ url: z.string().url(), method: z.literal('POST'), fields: z.record(z.string().min(1), z.string()) })
        .safeParse(await this.transport.request('/search/by_image/upload', { content_type: file.mime }, bounds))
      if (!result.success) throw visualSearchProtocolError('Unsplash returned an invalid visual search upload grant.')
      const target = new URL(result.data.url)
      if (target.origin !== 'https://searched-images.s3.us-west-2.amazonaws.com' || target.port || target.username || target.password || target.hash) {
        throw visualSearchProtocolError('Unsplash returned an unapproved visual search upload origin.')
      }
      const expectedKey = result.data.fields.key
      if (!expectedKey || /[\r\n\0]/.test(expectedKey)) throw visualSearchProtocolError('The visual search upload grant has an invalid key.')
      return { ...result.data, expectedKey }
    })
    const uploadedKey = await wrapVisualSearchStep('s3-upload', async () => {
      const ext = file.mime === 'image/png' ? 'png' : file.mime === 'image/webp' ? 'webp' : 'jpg'
      const xml = await uploadPresigned.call(this.transport, grant.url, grant.fields, { bytes: file.bytes, mime: file.mime, filename: `reference.${ext}` }, bounds)
      const key = /<Key>([^<]+)<\/Key>/.exec(xml)?.[1]?.trim() || grant.expectedKey
      if (key !== grant.expectedKey) throw visualSearchProtocolError('The visual search upload receipt does not match the grant.')
      return key
    })
    return wrapVisualSearchStep('create-session', async () => {
      const result = z.object({ uuid: identity }).safeParse(await postJson.call(this.transport, '/search/by_image', { upload: uploadedKey }, bounds))
      if (!result.success) throw visualSearchProtocolError('Unsplash returned an invalid visual search session ID.')
      return result.data.uuid
    })
  }

  /** @param id Stable photo ID. @param bounds Request limits. @returns Fresh media locations with the same identity. */
  async photo(id: string, bounds: RequestBounds): Promise<GalleryPhoto> {
    identity.parse(id)
    const value = photoView(await this.transport.request(`/photos/${encodeURIComponent(id)}`, {}, bounds))
    if (value.id !== id) throw failure()
    return value
  }

  /** @param id Explicitly selected photo. @param bounds Existing authenticated request limits. @param referenceUrl Verified photo location used to match the granted image. @returns The service-issued download location; this method issues only a GET and never calls billing endpoints. */
  async download(id: string, bounds: RequestBounds, referenceUrl: string): Promise<string> {
    identity.parse(id)
    const value = z.object({ url: z.string() }).parse(await this.transport.request('/photos/' + encodeURIComponent(id) + '/download', {}, bounds))
    const url = new URL(value.url), reference = new URL(unsplashMediaUrl(referenceUrl))
    const location = url.hostname === 'delivery.unsplash.com' ? unsplashDeliveryUrl(value.url).href : unsplashMediaUrl(value.url)
    if (url.pathname !== reference.pathname) throw failure()
    return location
  }

  private async page<T extends { id: string }>(endpoint: string, params: Record<string, string | number>, cursor: string | null, pageSize: number, bounds: RequestBounds, parse: (value: unknown) => T): Promise<GalleryPage<T>> {
    if (!Number.isSafeInteger(pageSize) || pageSize < 1 || pageSize > 100) throw invalidInput('The gallery page size is invalid.')
    const key = hash({ endpoint, params, pageSize })
    let saved: z.infer<typeof cursorSchema>
    try { saved = cursor === null ? { v: 1, key, page: 1, offset: 0 } : cursorSchema.parse(JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'))); if (saved.key !== key) throw failure(true) }
    catch (error) { throw failure(true) }
    const raw = await this.transport.request(endpoint, { ...params, page: saved.page, per_page: Math.min(pageSize, 30) }, bounds)
    const envelope = z.object({ results: z.array(z.unknown()), total: z.number().int().nonnegative().optional(), total_pages: z.number().int().nonnegative().optional() }).parse(Array.isArray(raw) ? { results: raw } : raw)
    if (envelope.results.length > 100) throw failure()
    const all = envelope.results.map(parse), digest = hash(all.map(item => item.id))
    if (new Set(all.map(item => item.id)).size !== all.length || saved.offset > all.length || saved.offset > 0 && saved.digest !== digest || saved.offset === 0 && all.length > 0 && saved.priorDigest === digest) throw failure(true)
    const items = all.slice(saved.offset, saved.offset + pageSize), offset = saved.offset + items.length
    // Web 搜索可能固定返回 20 张；页内偏移保留多出的图片，不能截断后直接翻到下一页。
    const seen = saved.seen ?? (saved.page - 1) * Math.min(pageSize, 30)
    const morePages = envelope.total_pages !== undefined ? saved.page < envelope.total_pages : envelope.total !== undefined ? seen + all.length < envelope.total : all.length >= Math.min(pageSize, 30)
    const nextCursor = offset < all.length ? encode({ ...saved, offset, digest }) : all.length && morePages ? encode({ v: 1, key, page: saved.page + 1, offset: 0, seen: seen + all.length, priorDigest: digest }) : null
    return { items, nextCursor, ...(envelope.total !== undefined ? { total: envelope.total } : {}) }
  }
}

/** Search jobs consume the same Unsplash adapter as the interactive gallery browser. */
export class UnsplashSourceProvider implements ImageSourceProvider {
  readonly config = { lookup: { endpoint: 'https://unsplash.com/napi/photos', method: 'GET' as const, idField: 'id', response: { id: '/id', previewUrl: '/urls/small' } } }
  /** @param api Frozen account-scoped API client. */
  constructor(private readonly api: UnsplashApi) {}
  /** @param query Fixed keywords, filters and size. @param cursor Saved continuation. @param bounds Reserved request limits. @returns Stable candidate identities. */
  async search(query: SourceQuery, cursor: string | null, bounds: RequestBounds & { seenCursors?: readonly string[] }): Promise<SourcePage> {
    if (query.language || query.filter) throw invalidInput('This Unsplash source does not accept custom language or filter expressions.')
    const page = await this.api.photos({ kind: 'search', query: query.query, ...(query.orientation ? { orientation: query.orientation } : {}), ...(query.orderBy ? { orderBy: query.orderBy } : {}), ...(query.plus ? { plus: query.plus } : {}) }, cursor, query.pageSize, bounds)
    if (page.nextCursor && (page.nextCursor === cursor || bounds.seenCursors?.includes(page.nextCursor))) throw failure(true)
    return { items: page.items.map(item => this.item(item)), nextCursor: page.nextCursor }
  }
  /** @param photoId Seed photo identity. @param cursor Saved continuation. @param pageSize Page size. @param bounds Reserved request limits. @returns Visually related Unsplash candidates. */
  async related(photoId: string, cursor: string | null, pageSize: number, bounds: RequestBounds & { seenCursors?: readonly string[] }): Promise<SourcePage> {
    const page = await this.api.photos({ kind: 'related', photoId }, cursor, pageSize, bounds)
    if (page.nextCursor && (page.nextCursor === cursor || bounds.seenCursors?.includes(page.nextCursor))) throw failure(true)
    return { items: page.items.map(item => this.item(item)), nextCursor: page.nextCursor }
  }
  /** @param image Resized query image bytes and MIME. @param pageSize Requested page size. @param bounds Bounded request limits. @returns Visually similar Unsplash candidates. */
  async searchByImage(image: { bytes: Uint8Array; mime: string }, pageSize: number, bounds: RequestBounds): Promise<SourcePage> {
    const visualSearchId = await this.api.createVisualSearch(image, bounds)
    const page = await wrapVisualSearchStep('fetch-results', () => this.api.photos({ kind: 'visual', visualSearchId }, null, pageSize, bounds))
    return { items: page.items.map(item => this.item(item)), nextCursor: page.nextCursor }
  }
  /** @param id Stable photo identity. @param bounds Request limits. @returns Refreshed original and preview locations. */
  async lookup(id: string, bounds: RequestBounds): Promise<SourceItem> {
    const photo = await this.api.photo(id, bounds), item = this.item(photo)
    if (!photo.premium) return item
    try { return { ...item, originalUrl: await this.api.download(id, bounds, photo.referenceUrl) } }
    catch (error) {
      if (error instanceof MediaError && error.code === 'source-access-denied') return { ...item, originalUnavailable: 'restricted' }
      throw error
    }
  }
  private item(photo: GalleryPhoto): SourceItem { return { providerAssetId: photo.id, previewUrl: photo.referenceUrl, thumbnailUrl: photo.thumbnailUrl, ...(photo.originalUrl ? { originalUrl: photo.originalUrl } : {}), width: photo.width, height: photo.height, ...(photo.promoted ? { promoted: true } : {}), ...(photo.likes !== undefined ? { likes: photo.likes } : {}), ...(photo.photographerUrl !== 'https://unsplash.com' ? { photographer: photo.photographerUrl } : {}) } }
}
