/** Built-in sourcing templates with public previews and bounded remote vision reads. */
import { createHash } from 'node:crypto'
import { SafeHttpClient, type HttpClient, type RequestBounds } from '../media/network.ts'
import { sourcingSkillSchema, type SourcingSkill } from '../shared/sourcing.ts'
import { CuratorError } from '../shared/errors.ts'
import { curatedBuiltinSourcingSkillDefinitions } from './builtin-sourcing-skills-data.ts'

/** Public origin serving the curated sample images. */
export const builtinSourcingSampleOrigin = 'https://shengbo-xjp.oss-ap-southeast-1.aliyuncs.com'

/** Stable sample identity and independent remote display and vision representations. */
export type BuiltinSourcingSampleMeta = {
  readonly imageId: string; readonly sourceUrl: string; readonly thumbnailUrl: string; readonly previewUrl: string
  readonly distillUrl: string; readonly visualUrl: string; readonly sha256: string; readonly mime: 'image/jpeg'
}

const samplesById = new Map<string, BuiltinSourcingSampleMeta>(curatedBuiltinSourcingSkillDefinitions.flatMap(skill => skill.samples.map(sample => [sample.imageId, {
  imageId: sample.imageId, sourceUrl: sample.sourceUrl, sha256: sample.sha256, mime: sample.mime,
  thumbnailUrl: sample.sourceUrl + '?x-oss-process=image/resize,m_lfit,w_480/format,webp',
  previewUrl: sample.sourceUrl + '?x-oss-process=image/resize,m_lfit,w_1600/format,webp',
  distillUrl: sample.sourceUrl + '?x-oss-process=image/resize,m_lfit,w_1280/format,jpg',
  visualUrl: sample.sourceUrl + '?x-oss-process=image/resize,m_lfit,w_640/format,jpg',
}] as const)))

/** Default templates; callers clone a template before applying profile edits. */
export const builtinSourcingSkills: readonly SourcingSkill[] = curatedBuiltinSourcingSkillDefinitions.map(({ id, criteria, samples }) => sourcingSkillSchema.parse({
  schemaVersion: 1, id, revision: 1, criteria,
  samples: samples.map(({ imageId, name, role, grade }) => {
    const meta = samplesById.get(imageId)!
    return { imageId, name, role, ...(grade === undefined ? {} : { grade }), thumbnailUrl: meta.thumbnailUrl, previewUrl: meta.previewUrl }
  }),
}))
const skillsById = new Map(builtinSourcingSkills.map(skill => [String(skill.id), skill]))

/** @param id Sourcing Skill identifier. @returns Its immutable default template, or undefined for a custom Skill. */
export function builtinSourcingSkill(id: string): SourcingSkill | undefined { return skillsById.get(id) }

/** @param imageId Sample identifier. @returns Public sample metadata, or undefined for a profile image. */
export function builtinSourcingSample(imageId: string): BuiltinSourcingSampleMeta | undefined { return samplesById.get(imageId) }

function unavailable(cause?: unknown) {
  return new CuratorError('reference-unavailable', 'sourcing', 'This built-in sample image is unavailable.', { cause })
}

/** Remote sample reads never write profile image storage. Successful reads are reused for the process lifetime so each sample travels from the public origin once. */
export class BuiltinSourcingSampleStore {
  private readonly reads = new Map<string, Promise<{ bytes: Buffer; mime: string; digest: string; byteLength: number; storageRef: string }>>()
  constructor(private readonly client: HttpClient = new SafeHttpClient({ allowedOrigins: [builtinSourcingSampleOrigin] })) {}

  /** @param imageId Built-in sample identifier. @param bounds Caller-owned byte, time, redirect and cancellation limits. @param variant Distillation view or compact review thumbnail. @returns Fetched raster bytes and their digest; the source URL identifies the remote reference. A failed read is never reused. */
  async read(imageId: string, bounds: RequestBounds, variant: 'distill' | 'thumbnail' | 'visual' = 'distill'): Promise<{ bytes: Buffer; mime: string; digest: string; byteLength: number; storageRef: string }> {
    const meta = builtinSourcingSample(imageId)
    if (!meta) throw unavailable()
    bounds.signal?.throwIfAborted()
    const key = `${imageId}:${variant}`
    let read = this.reads.get(key)
    if (!read) {
      read = this.fetch(meta, bounds, variant)
      this.reads.set(key, read)
      read.catch(() => { /* Rejections are rethrown to each current caller and must not survive as a cached failure. */ this.reads.delete(key) })
    }
    const result = await read
    bounds.signal?.throwIfAborted()
    if (result.byteLength > bounds.maxBytes) throw unavailable()
    return result
  }

  private async fetch(meta: BuiltinSourcingSampleMeta, bounds: RequestBounds, variant: 'distill' | 'thumbnail' | 'visual') {
    const response = await this.client.request(variant === 'visual' ? meta.visualUrl : variant === 'thumbnail' ? meta.thumbnailUrl : meta.distillUrl, { ...bounds, method: 'GET', headers: { accept: 'image/jpeg,image/png,image/webp' } })
    const mime = response.headers['content-type']?.split(';')[0]?.trim().toLowerCase()
    if (response.status !== 200 || !mime || !['image/jpeg', 'image/png', 'image/webp'].includes(mime) || !response.bytes.length) throw unavailable()
    return { bytes: response.bytes, mime, digest: createHash('sha256').update(response.bytes).digest('hex'), byteLength: response.bytes.length, storageRef: meta.sourceUrl }
  }
}
