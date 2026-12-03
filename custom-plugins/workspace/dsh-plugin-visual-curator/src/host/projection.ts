/** Settings and image preview projections for the direct crop workbench. */
import type { ConfigurationView } from '../client/contract.ts'
import type { DomainRepository } from '../domain/repository.ts'
import type { ImageVersion } from '../shared/model.ts'
import { configRevision, type CuratorConfig } from './config.ts'
import { runAggregateId } from './runtime.ts'

/** @param config Current defaults. @param ownerScopeId Cache scope for this profile. @param credentialStatus Presence only, never secret values. @returns Lightweight settings projection. */
export function projectConfiguration(config: CuratorConfig, ownerScopeId: string, credentialStatus: { source: boolean; vision: boolean; imageKeys?: Record<string, boolean> }): ConfigurationView {
  const { reasoningEffort, ...vision } = config.vision
  return { ownerScopeId, revision: configRevision(config), sourceConfigured: config.source.provider === 'unsplash' ? credentialStatus.source : !!config.source.endpoint && (!config.source.credentialRef || credentialStatus.source),
    visionConfigured: !!config.vision.model && config.vision.supportsMultipleImages && config.vision.supportsJson && (config.vision.backend === 'native' || config.vision.provider && config.vision.backend !== 'compatible' ? !!config.vision.provider : !!config.vision.endpoint && (!config.vision.credentialRef || credentialStatus.vision)),
    sourceCredentialConfigured: credentialStatus.source, visionCredentialConfigured: credentialStatus.vision, imageSources: { apiKeys: config.imageSources.apiKeys.map(item => ({ ...item, configured: credentialStatus.imageKeys?.[item.id] === true })) }, wallpaperImage: { imageProvider: config.wallpaper.imageProvider, imageSourceId: config.wallpaper.imageSourceId, imageModel: config.wallpaper.imageModel }, source: config.source, vision: { ...vision, ...(reasoningEffort ? { reasoningEffort } : {}) }, limits: config.limits }
}

type PreviewCandidate = Pick<ImageVersion, 'id' | 'assetId'> & { parentImageVersionId: string }

function previewCandidate(image: Readonly<ImageVersion>): PreviewCandidate | undefined {
  if (image.versionKind !== 'preview' || !image.parentImageVersionId || image.processing?.requestedRect) return undefined
  return { id: image.id, assetId: image.assetId, parentImageVersionId: image.parentImageVersionId }
}

/**
 * @param repository Committed image records.
 * @returns A lookup for one synchronous view. Selects the last preview in ID order, optionally requiring the parent's asset ID.
 */
export function createPreviewLookup(repository: DomainRepository) {
  const previewGroups = new Map<string, Map<string, PreviewCandidate[]>>()
  function previewsIn(aggregateId: string) {
    let groups = previewGroups.get(aggregateId)
    if (!groups) {
      groups = new Map()
      for (const row of repository.projectIn(aggregateId, 'imageVersion', previewCandidate)) {
        append(groups, row.parentImageVersionId, row)
      }
      previewGroups.set(aggregateId, groups)
    }
    return groups
  }
  return (image: Pick<ImageVersion, 'id' | 'assetId'>, runId?: string, matchAsset = true): PreviewCandidate | undefined => {
    const exact = repository.project('imageVersion', `${image.id}:preview`, previewCandidate)
    let winner = exact?.parentImageVersionId === image.id && (!matchAsset || exact.assetId === image.assetId) ? exact : undefined
    const owners = new Set([repository.ownerOf('imageVersion', image.id), `asset:${image.assetId}`, runId === undefined ? undefined : `run:${runId}`, runId === undefined ? undefined : runAggregateId(repository, runId)])
    for (const owner of owners) {
      if (owner === undefined) continue
      for (const row of previewsIn(owner).get(image.id) ?? []) {
        if ((!matchAsset || row.assetId === image.assetId) && (!winner || row.id > winner.id)) winner = row
      }
    }
    return winner
  }
}

function append<T>(groups: Map<string, T[]>, key: string, value: T): void {
  const rows = groups.get(key)
  if (rows) rows.push(value)
  else groups.set(key, [value])
}
