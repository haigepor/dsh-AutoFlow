/** In-memory original locations verified by one automatic search. Never serialize download grants. */
export class SearchOriginals {
  private readonly locations = new Map<string, { photoId: string; url: string }>()
  constructor(readonly runId: string, private readonly account: string) {}

  remember(imageId: string, photoId: string, url: string): void {
    this.locations.set(imageId, { photoId, url })
  }

  retainSelected(ids: ReadonlySet<string>): boolean {
    for (const id of this.locations.keys()) if (!ids.has(id)) this.locations.delete(id)
    return this.locations.size > 0
  }

  take(runId: string | undefined, account: string, imageId: string, photoId: string): string | undefined {
    if (runId !== this.runId || account !== this.account) return
    const location = this.locations.get(imageId)
    if (!location || location.photoId !== photoId) return
    this.locations.delete(imageId)
    const expires = new URL(location.url).searchParams.get('expires')
    if (expires !== null && !(Number(expires) * 1000 > Date.now())) return
    return location.url
  }
}
