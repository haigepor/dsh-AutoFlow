/** Human gallery browsing uses the configured account and approved media previews. */
import * as z from 'zod'
import type { RequestBounds } from '../media/index.ts'
import type { UnsplashApi } from '../media/unsplash.ts'
import { galleryAccountIdSchema, galleryPreviewPath } from '../shared/gallery.ts'
import { type DomainActor, type Json } from '../shared/model.ts'
import { CuratorError } from '../shared/errors.ts'
import type { CuratorConfig } from './config.ts'
import { toJson } from './runtime.ts'
import { GalleryIdentityVerifier } from './gallery-identity.ts'

const photoScope = z.discriminatedUnion('kind', [z.strictObject({ kind: z.literal('bookmarks') }), z.strictObject({ kind: z.literal('collection'), collectionId: z.string().regex(/^[A-Za-z0-9_-]{1,128}$/) })])
const listingSchema = z.object({ accountId: galleryAccountIdSchema.optional(), cursor: z.string().max(8192).nullable().default(null), pageSize: z.number().int().positive().max(100).optional(), refreshIdentity: z.boolean().optional() })
type ApiFactory = (config: CuratorConfig, accountId?: string, provisionalRef?: string, provisionalCookie?: string) => Promise<UnsplashApi>

/** No gallery operation sends a remote mutation or exposes the account secret to the browser. */
export class GalleryService {
  private readonly identities: GalleryIdentityVerifier
  /** @param config Validated profile settings. @param api Account-isolated API factory. */
  constructor(private readonly config: CuratorConfig, private readonly api: ApiFactory) {
    this.identities = new GalleryIdentityVerifier(config.source.unsplash.identityCacheTtlMs)
  }

  /** @param operation Human workbench operation. @param args Wire parameters; unsaved sessions are consumed only by connection validation. @param actor Authenticated owner. @param signal Caller and plugin lifetime. @returns Safe account or gallery metadata. */
  async action(operation: string, args: Record<string, Json>, actor: DomainActor, signal: AbortSignal): Promise<Json> {
    if (actor.kind !== 'human') throw new CuratorError('owner-denied', 'gallery', 'Gallery account management requires the authenticated workbench.')
    const bounds: RequestBounds = { maxBytes: this.config.limits.maxResponseBytes, timeoutMs: this.config.limits.requestTimeoutMs, maxRedirects: this.config.limits.maxRedirects, signal: AbortSignal.any([signal, AbortSignal.timeout(this.config.limits.requestTimeoutMs)]) }
    if (operation === 'gallery-validate') {
      const { credentialRef, cookie } = z.object({ credentialRef: z.string().regex(/^[A-Za-z_][A-Za-z0-9_]*$/), cookie: z.string().min(1).max(this.config.limits.maxClientRequestBytes).optional() }).parse(args)
      return toJson(await (await this.api(this.config, undefined, credentialRef, cookie)).me(bounds))
    }
    const listing = listingSchema.parse(args), api = await this.api(this.config, listing.accountId)
    try {
      if (operation === 'gallery-collections') {
        const me = await this.verifyAccount(api, listing.accountId, bounds, listing.refreshIdentity)
        const page = await api.collections(me.username, listing.cursor, listing.pageSize ?? this.config.limits.pageSize, bounds)
        return toJson({ account: me, ...page, items: page.items.map(folder => ({ ...folder, ...(folder.coverUrl && this.config.source.unsplash.previewTransport === 'host' ? { coverPath: galleryPreviewPath(folder.coverUrl) } : {}) })) })
      }
      if (operation === 'gallery-photos') {
        const { scope } = z.object({ scope: photoScope }).parse(args)
        await this.verifyAccount(api, listing.accountId, bounds, listing.refreshIdentity)
        const page = await api.photos(scope, listing.cursor, listing.pageSize ?? this.config.limits.pageSize, bounds)
        return toJson({ ...page, items: page.items.map(photo => ({ ...photo, ...(this.config.source.unsplash.previewTransport === 'host' ? { thumbnailPath: galleryPreviewPath(photo.thumbnailUrl), previewPath: galleryPreviewPath(photo.referenceUrl) } : {}) })) })
      }
      throw new CuratorError('invalid-input', 'gallery', 'The gallery operation is unavailable.')
    } catch (error) {
      if (error && typeof error === 'object' && 'code' in error && ['source-auth-required', 'source-access-denied', 'owner-denied'].includes(String(error.code))) this.identities.invalidate(api)
      throw error
    }
  }

  private async verifyAccount(api: UnsplashApi, id: string | undefined, bounds: RequestBounds, forceFresh = false) {
    const saved = this.config.source.unsplash.accounts.find(item => item.id === id)
    if (!saved) throw new CuratorError('configuration-required', 'gallery', 'Select a connected gallery account.')
    return await this.identities.verify(api, saved, bounds, { forceFresh })
  }

  /** Drain shared identity checks before provider disposal. */
  async dispose(): Promise<void> { await this.identities.dispose() }
}
