/** Documented Unsplash API calls for the sourcing workbench. */
import * as z from 'zod'
import { CuratorError } from '../shared/errors.ts'
import { SafeHttpClient, type HttpClient, type RequestBounds } from './network.ts'

const apiOrigin = 'https://api.unsplash.com'
const mediaOrigin = 'https://images.unsplash.com'
const siteOrigin = 'https://unsplash.com'
const photoId = z.string().regex(/^[A-Za-z0-9_-]{1,128}$/)

function urlAt(origin: string, path: RegExp) {
  return z.url().max(2048).refine(raw => {
    const url = new URL(raw)
    return url.origin === origin && !url.username && !url.password && !url.hash && path.test(url.pathname)
      && !url.pathname.split('/').some(segment => segment === '.' || segment === '..')
  })
}

const downloadLocation = urlAt(apiOrigin, /^\/photos\/[A-Za-z0-9_-]+\/download$/)
const mediaUrl = urlAt(mediaOrigin, /^\/(?:[A-Za-z0-9._~%-]+\/)*[A-Za-z0-9._~%-]+$/)
const photoUrl = urlAt(siteOrigin, /^\/photos\/[^/]+$/)
const photographerUrl = urlAt(siteOrigin, /^\/@[^/]+$/)
/** Official photo fields that may be persisted by the Host. */
export const unsplashOfficialPhotoSchema = z.object({
  id: photoId,
  width: z.number().int().positive(), height: z.number().int().positive(),
  description: z.string().nullish(), alt_description: z.string().nullish(),
  urls: z.object({ regular: mediaUrl, thumb: mediaUrl }),
  links: z.object({ html: photoUrl, download_location: downloadLocation }),
  user: z.object({ name: z.string().trim().min(1).max(160), links: z.object({ html: photographerUrl }) }),
}).refine(item => new URL(item.links.download_location).pathname === `/photos/${item.id}/download`)
const pageSchema = z.object({ total_pages: z.number().int().nonnegative(), results: z.array(unsplashOfficialPhotoSchema).max(30) })
const downloadSchema = z.object({ url: mediaUrl })

/** Snapshot of attributable source fields with a Host-owned download location. */
export type UnsplashOfficialPhoto = z.infer<typeof unsplashOfficialPhotoSchema>

/** Official search and download tracking share one exact-origin API client. */
export class UnsplashOfficialApi {
  constructor(private readonly key: string, private readonly api: HttpClient = new SafeHttpClient({ allowedOrigins: [apiOrigin] }), private readonly media: HttpClient = new SafeHttpClient({ allowedOrigins: [mediaOrigin] })) {}

  /** @param query User-selected search phrase. @param page One-based page. @param size Results requested, at most 30. @param bounds Reserved transfer limits. @returns Validated photos and page count. */
  async search(query: string, page: number, size: number, bounds: RequestBounds) {
    const url = new URL('/search/photos', apiOrigin)
    url.search = new URLSearchParams({ query, page: String(page), per_page: String(Math.min(size, 30)), content_filter: 'high', order_by: 'relevant' }).toString()
    return pageSchema.parse(await this.json(url.href, bounds))
  }

  /** @param item Validated official photo. @param bounds Reserved media limits. @returns Preview bytes for pixel review. */
  async preview(item: UnsplashOfficialPhoto, bounds: RequestBounds) {
    return await this.image(item.urls.regular, bounds)
  }

  /** @param item Validated official photo. @param apiBounds Reserved tracking limits. @param mediaBounds Reserved media limits. @returns Original bytes after successful download tracking. */
  async original(item: UnsplashOfficialPhoto, apiBounds: RequestBounds, mediaBounds: RequestBounds) {
    const result = downloadSchema.parse(await this.json(downloadLocation.parse(item.links.download_location), apiBounds))
    return await this.image(result.url, mediaBounds)
  }

  private async json(url: string, bounds: RequestBounds): Promise<unknown> {
    const result = await this.api.request(url, { ...bounds, maxRedirects: 0, method: 'GET', headers: { authorization: `Client-ID ${this.key}`, 'accept-version': 'v1', accept: 'application/json' } })
    if (result.status !== 200) throw new CuratorError('source-protocol-error', 'unsplash-api', 'The official Unsplash API did not accept the request.', { retryable: result.status === 429 || result.status >= 500 })
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(result.bytes))
  }

  private async image(url: string, bounds: RequestBounds) {
    const response = await this.media.request(mediaUrl.parse(url), { ...bounds, method: 'GET', headers: { accept: 'image/jpeg,image/png,image/webp' } })
    if (response.status !== 200) throw new CuratorError('source-protocol-error', 'unsplash-api', 'Unsplash did not return the requested image.', { retryable: response.status >= 500 })
    return { bytes: response.bytes, mime: response.headers['content-type']?.split(';')[0] }
  }
}
