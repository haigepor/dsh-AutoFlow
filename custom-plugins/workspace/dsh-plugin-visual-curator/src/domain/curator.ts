/** Profile record access for saved original and processed images. */
import type { Asset, DomainActor, ImageVersion, RecordKind, RecordOf } from '../shared/model.ts'
import { CuratorError } from '../shared/errors.ts'
import { DomainRepository, openCuratorRepository } from './repository.ts'

/** Authenticated access to one profile's committed records. */
export class CuratorDomain {
  private readonly familyAliases = new WeakMap<object, Map<string, string>>()

  constructor(readonly profileId: string, readonly repository: DomainRepository, private readonly options: { close?: () => Promise<void> } = {}) {}

  /** @param kind Record tag. @param id Committed ID. @returns Record or a safe missing-reference error. */
  require<K extends RecordKind>(kind: K, id: string): RecordOf<K> {
    const record = this.repository.get(kind, id)
    if (!record) throw new CuratorError('reference-unavailable', 'reference-check', `The requested ${kind} is unavailable.`)
    return record
  }
  /** @param id Pixel version. @param actor Host-created identity. @returns Authorized image and asset. */
  authorizedImage(id: string, actor: DomainActor): { image: ImageVersion; asset: Asset } {
    this.repository.assertProfile(actor.profileId)
    const image = this.require('imageVersion', id)
    const asset = this.require('asset', image.assetId)
    if (asset.access.kind === 'session-run' && asset.access.sessionId !== actor.sessionId) throw new CuratorError('owner-denied', 'authorization', 'This image belongs to another Session.')
    return { image, asset: { ...asset, familyId: this.familyOf(asset.familyId) } }
  }

  /** @param familyId Immutable family identity. @returns The canonical family ID after historical merges. */
  familyOf(familyId: string): string {
    const scope = this.repository.readSnapshotIdentity()
    let aliases = scope ? this.familyAliases.get(scope) : undefined
    if (!aliases) { aliases = new Map(this.repository.list('familyGroup').flatMap(group => group.aliases.map(alias => [alias, group.familyId] as const))); if (scope) this.familyAliases.set(scope, aliases) }
    const visited = new Set<string>()
    while (aliases.has(familyId)) {
      if (visited.has(familyId)) throw new CuratorError('constraint-conflict', 'family-group', 'Family aliases contain a cycle.')
      visited.add(familyId)
      familyId = aliases.get(familyId)!
    }
    return familyId
  }

  /** Release the profile writer after consumers finish. */
  async close(): Promise<void> { if (this.options.close) await this.options.close(); else await this.repository.close() }
}

/** @param options Profile repository options. @returns Domain with the exclusive profile writer. */
export async function openCuratorDomain(options: Parameters<typeof openCuratorRepository>[0]): Promise<CuratorDomain> {
  const opened = await openCuratorRepository(options)
  return new CuratorDomain(options.profileId, opened.repository, { close: opened.close })
}
