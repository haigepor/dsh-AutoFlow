/** Saved-image deletion previews use the same directory, inventory and quota as imports and crops. */
import type { CuratorDomain } from '../domain/curator.ts'
import type { AssetFiles } from '../media/assets.ts'
import { imageStorageCatalogSchema } from '../shared/image-storage.ts'
import { referencedImageStorageFiles } from './image-storage.ts'
import { dataOf } from './runtime.ts'
import { wallpaperStateSchema } from '../shared/wallpaper.ts'

/** @param domain Current profile records. @param files Current media owner. @param offset Requested page. @param pageSize Profile page size. @returns Image-file inventory with original, accepted-result and task impacts. */
export async function imageStorageCatalog(domain: CuratorDomain, files: AssetFiles, offset: number, pageSize: number, options?: { fresh?: boolean }) {
  const { revision, blobs: inventory } = await files.inspectStorage(referencedImageStorageFiles(domain.repository), options)
  const assetRows = domain.repository.list('asset')
  const assets = new Map<string, (typeof assetRows)[number]>(assetRows.map(asset => [asset.id, asset]))
  const versions = domain.repository.list('imageVersion')
  const byId = new Map<string, (typeof versions)[number]>(versions.map(image => [image.id, image]))
  const byFile = new Map(versions.map(image => [image.blob.storageRef, image]))
  const originals = new Map([...assets.values()].filter(asset => asset.originalBlob).map(asset => [asset.originalBlob?.storageRef, asset]))
  const passed = new Set<string>(), tasks = new Map<string, Set<string>>()
  for (const run of domain.repository.list('run')) {
    const collect = (value: unknown): void => {
      if (typeof value === 'string') {
        const image = byId.get(value)
        if (!image) return
        for (const ref of [image.blob.storageRef, assets.get(image.assetId)?.originalBlob?.storageRef]) {
          if (!ref) continue
          const owners = tasks.get(ref) ?? new Set<string>()
          owners.add(run.id); tasks.set(ref, owners)
        }
        return
      }
      if (Array.isArray(value)) { for (const child of value) collect(child); return }
      if (value !== null && typeof value === 'object') for (const child of Object.values(value)) collect(child)
    }
    collect(run)
    const wallpaper = dataOf(run).checkpoint.wallpaper
    if (wallpaper && typeof wallpaper === 'object' && !Array.isArray(wallpaper)) {
      for (const item of wallpaperStateSchema.parse(wallpaper).items.filter(item => item.status === 'passed')) {
        const id = item.attempts.at(-1)?.outputId, image = id ? byId.get(id) : undefined
        if (image) passed.add(image.blob.storageRef)
      }
    }
  }
  const sorted = inventory.toSorted((a, b) => b.bytes - a.bytes || a.ref.localeCompare(b.ref))
  return imageStorageCatalogSchema.parse({ revision, total: sorted.length, offset,
    totals: { bytes: sorted.reduce((sum, file) => sum + file.bytes, 0), originals: sorted.filter(file => originals.has(file.ref)).length, passed: sorted.filter(file => passed.has(file.ref)).length, tasks: new Set(sorted.flatMap(file => [...tasks.get(file.ref) ?? []])).size },
    items: sorted.slice(offset, offset + pageSize).map(file => {
      const image = byFile.get(file.ref), asset = originals.get(file.ref) ?? (image ? assets.get(image.assetId) : undefined)
      const preview = image ?? versions.find(version => version.assetId === asset?.id)
      return { id: file.ref.slice(9), bytes: file.bytes, name: asset?.source.description ?? file.ref.slice(9, 21), kind: originals.has(file.ref) ? 'original' : image?.versionKind ?? 'artifact', ...(preview ? { imageVersionId: preview.id } : {}), original: originals.has(file.ref), passed: passed.has(file.ref), tasks: tasks.get(file.ref)?.size ?? 0 }
    }),
  })
}
