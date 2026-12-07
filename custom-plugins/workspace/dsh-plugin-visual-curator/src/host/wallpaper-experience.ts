/** Profile-local cases and available wallpaper composition Skills. */
import * as z from 'zod'
import type { CuratorDomain } from '../domain/curator.ts'
import { contentDigest } from '../domain/repository.ts'
import type { DomainActor, RunRecord } from '../shared/model.ts'
import { wallpaperExperienceSchema, type WallpaperExperience, type WallpaperState } from '../shared/wallpaper.ts'
import { wallpaperBaseSkill } from '../shared/wallpaper-prompts.ts'
import { toJson } from './runtime.ts'
import { CuratorError } from '../shared/errors.ts'

const aggregateId = 'wallpaper-experience:v1'

export class WallpaperExperienceStore {
  private updates: Promise<void> = Promise.resolve()
  private readonly listeners = new Set<() => void>()
  constructor(private readonly domain: CuratorDomain) {}

  /**
   * @returns Validated current catalog or the bundled starting Skill before any case exists.
   */
  read(): WallpaperExperience {
    const saved = this.domain.repository.manifest(aggregateId)
    if (saved) {
      const state = wallpaperExperienceSchema.parse(saved.state)
      return { ...state, cases: state.cases.map(row => ({ ...row, familyId: this.domain.familyOf(row.familyId) })), distilledFamilyIds: [...new Set(state.distilledFamilyIds.map(id => this.domain.familyOf(id)))] }
    }
    return { version: 1, cases: [], active: 'bundled-v1', autoPromote: false, lastDistilledCount: 0, distilledFamilyIds: [], versions: [{ id: 'bundled-v1', content: wallpaperBaseSkill, createdAt: '2026-11-05T00:00:00.000Z', status: 'active', reason: 'bundled-starting-guidance', caseIds: [] }] }
  }
  /**
   * @returns Bounded active content frozen by each newly accepted wallpaper task.
   */
  skill(): { id: string; content: string } { const state = this.read(), version = state.versions.find(row => row.id === state.active)!; return { id: version.id, content: version.content } }
  /**
   * @param listener Native catalog refresh.
   * @returns Subscription disposer.
   */
  subscribe(listener: () => void): () => void { this.listeners.add(listener); return () => { this.listeners.delete(listener) } }
  private update(change: (state: WallpaperExperience) => void): Promise<void> {
    const work = this.updates.then(async () => {
      const state = this.read(); change(state)
      wallpaperExperienceSchema.parse(state)
      const previous = this.domain.repository.manifest(aggregateId), operationId = contentDigest(state)
      if (previous && contentDigest(previous.state) === operationId) return
      await this.domain.repository.commit({ aggregateId, expectedRevision: previous?.revision ?? 0, operationId, request: toJson(state), records: [], state: toJson(state) })
      for (const listener of this.listeners) listener()
    })
    this.updates = work.then(() => {}, () => {}); return work
  }

  /** Preserve inferred outcomes separately from later explicit human benchmark decisions.
   * @param run Completed execution.
   * @param wallpaper Actual per-source results.
   * @returns Durable case capture.
   */
  async record(run: RunRecord, wallpaper: WallpaperState): Promise<void> {
    await this.update(state => {
      for (const item of wallpaper.items) {
        const id = contentDigest({ runId: run.id, imageVersionId: item.imageVersionId }).slice(10)
        if (state.cases.some(row => row.id === id) || !item.attempts.length) continue
        state.cases.push({ id, familyId: item.familyId, runId: run.id, imageVersionId: item.imageVersionId, mode: item.attempts.at(-1)!.plan.mode, passed: item.status === 'passed', rounds: item.attempts.length, needsGeneration: item.attempts.some(row => row.needsOutpaint), reason: item.reason ?? item.status, learningEligible: item.status === 'passed' || item.attempts.some(row => row.review || row.checks.length), benchmark: false })
      }
    })
  }

  /** Apply authenticated benchmark labels or choose a previously evaluated Skill revision.
   * @param raw Explicit owner action.
   * @param actor Authenticated human; model callers cannot create benchmark truth.
   * @returns Current catalog.
   */
  async action(raw: unknown, actor: DomainActor): Promise<WallpaperExperience> {
    if (actor.kind !== 'human') throw new CuratorError('owner-denied', 'wallpaper-experience', 'Only the authenticated owner can confirm benchmark expectations or change the active Skill.')
    const input = z.discriminatedUnion('kind', [z.strictObject({ kind: z.literal('benchmark'), caseId: z.string(), expectedPass: z.boolean() }), z.strictObject({ kind: z.literal('auto'), enabled: z.boolean() }), z.strictObject({ kind: z.literal('activate'), versionId: z.string() })]).parse(raw)
    await this.update(state => {
      if (input.kind === 'auto') state.autoPromote = input.enabled
      else if (input.kind === 'benchmark') {
        const sample = state.cases.find(row => row.id === input.caseId)
        if (!sample) throw new CuratorError('reference-unavailable', 'wallpaper-benchmark', 'This case is unavailable.')
        sample.benchmark = true; sample.expectedPass = input.expectedPass; sample.confirmedBy = actor.id; sample.confirmedAt = new Date().toISOString()
      } else {
        const target = state.versions.find(row => row.id === input.versionId)
        if (!target || !['verified', 'active', 'retired'].includes(target.status)) throw new CuratorError('constraint-conflict', 'wallpaper-skill', 'Only a verified or previously active Skill can be selected.')
        for (const version of state.versions) if (version.status === 'active') version.status = 'retired'
        target.status = 'active'; state.active = target.id
      }
    })
    return this.read()
  }
}
