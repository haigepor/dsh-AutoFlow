import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test, { type TestContext } from 'node:test'
import { setImmediate } from 'node:timers/promises'
import sharp from 'sharp'
import { Context } from '@deepseek-ai/cordis'
import { brandString } from '@deepseek-ai/dsh-brand'
import { resolveRetryPolicy, type ReasoningEffortId, type GenerateOptions, type LlmResolvedModelInfo } from '@deepseek-ai/dsh-llm'
import type { AttachmentId, ImageAttachmentRef, SaveImageAttachment } from '@deepseek-ai/dsh-attachment'
import { NativeVisionProvider } from '../src/host/native-vision.ts'
import type { SessionId } from '@deepseek-ai/dsh-session'
import SessionStore from '@deepseek-ai/dsh-session-store'
import { createLiveSession, MemorySessionDataService } from '@deepseek-ai/dsh-agent-loop-testkit'
import type { Agent } from '@deepseek-ai/dsh-agent'
import type { ToolCallId } from '@deepseek-ai/dsh-llm/types'
import { CuratorAgentOperations, type AgentOperationKind, type HumanApprovalReceipt } from '../src/host/agent-operations.ts'
import { z } from 'zod'
import { CuratorDomain } from '../src/domain/curator.ts'
import { contentDigest, DomainRepository, MemoryDomainAdapter } from '../src/domain/repository.ts'
import { resolveConfig, resolveCurrentConfig } from '../src/host/config.ts'
import { DirectCropTasks } from '../src/host/direct-crop.ts'
import { importedRecords } from '../src/host/imports.ts'
import { BuiltinSourcingSampleStore, builtinSourcingSkills, builtinSourcingSample, builtinSourcingSampleOrigin } from '../src/host/builtin-sourcing-skills.ts'
import { SourcingTasks, evaluateSourcingSubjectScale, recoverSourcingReviewOutput, sourcingImageManifestKey, rankCandidates } from '../src/host/sourcing.ts'
import { createSubagentScheduler, type SubagentScheduler } from '../src/host/subagent-scheduler.ts'
import { dataOf, RunEngine, specOf, toJson } from '../src/host/runtime.ts'
import { WallpaperWorkflows } from '../src/host/wallpaper-workflow.ts'
import { AssetFiles } from '../src/media/assets.ts'
import { extractSourcingClarityCrops } from '../src/media/sourcing-clarity.ts'
import type { HttpClient, HttpRequest, RequestBounds } from '../src/media/network.ts'
import { UnsplashApi } from '../src/media/unsplash.ts'
import { MediaError } from '../src/media/errors.ts'
import { galleryPreviewPath, type GalleryPhoto, type GalleryPhotoId, type GalleryPhotoScope } from '../src/shared/gallery.ts'
import { UnsplashOfficialApi } from '../src/media/unsplash-official-api.ts'
import { StructuredVisionProvider, type VisionBounds, type VisionInput, type VisionRequestDescriptor } from '../src/media/vision.ts'
import { sourcingExecutionListSchema, sourcingExecutionReadSchema, sourcingExecutionStreamFrameSchema } from '../src/shared/sourcing-execution.ts'
import { sourcingHistoryClearInputSchema, sourcingHistoryClearSchema, sourcingHistoryListSchema } from '../src/shared/sourcing.ts'
import type { DomainActor, Json } from '../src/shared/model.ts'
import {
  documentarySkill, matchBlockedCoupleMetadata, sourcingHandoffSchema, sourcingPolicyVersion, sourcingReviewOutputSchema, sourcingReviewSchema,
  sourcingRuleIds, sourcingRunSchema, sourcingSkillSchema, sourcingStatus,
  type SourcingAdaptation, type SourcingReview, type SourcingRun, type SourcingSkill,
} from '../src/shared/sourcing.ts'
import { wallpaperReviewKeys, wallpaperStateSchema, wallpaperViewSchema } from '../src/shared/wallpaper.ts'
import { wallpaperDecisionSettingsSchema } from '../src/shared/wallpaper-decision.ts'
import { serviceFixture } from './helpers/service-fixture.ts'
import { wallpaperFixtureResponse } from './helpers/wallpaper-response.ts'

const skillResponse = z.object({ skill: sourcingSkillSchema })
const skillsResponse = z.object({ skills: z.array(sourcingSkillSchema) })
const runResponse = z.object({ run: sourcingRunSchema })
const permitted = { decision: 'pass', evidence: 'The relevant features are clearly visible.' } as const
const violation = { decision: 'fail', evidence: 'The shoulder is visibly uncovered.' } as const
const uncertain = { decision: 'unclear', evidence: 'The relevant area is partly outside the frame.' } as const
const ready = { potential: 'ready', hint: 'Keep the vertical frame and open clock area above the subject.' } as const
const cropOutpaint = { potential: 'crop-outpaint', hint: 'Trim the empty left edge and extend the sky above the subject.' } as const
const unsuitable = { potential: 'unsuitable', hint: 'The original cuts through the subject; extending the frame would invent details.' } as const
const legacy = { policy: { R1: permitted, R2: permitted, R3: permitted, R4: permitted }, style: permitted }
const pass = { policy: { R1: permitted, R2: permitted, R3: permitted, R4: permitted, R5: permitted }, style: permitted, adaptation: ready } satisfies SourcingReview
const blocked = { ...pass, policy: { ...pass.policy, R1: violation } } satisfies SourcingReview
const conflict = { code: 'constraint-conflict' }

type Dependencies = ConstructorParameters<typeof SourcingTasks>[0]
type GallerySession = Awaited<ReturnType<Dependencies['unsplash']>>
type VisionReply = (input: VisionInput, operation: VisionRequestDescriptor['operation'], bounds: VisionBounds) => unknown | Promise<unknown>

class FixtureVision extends StructuredVisionProvider {
  readonly calls: VisionInput[] = []

  constructor(private readonly reply: VisionReply) {
    super({ endpoint: 'https://vision.example/', model: 'fixture-vision', supportsMultiImage: true,
      maxImages: 16, maxImageBytes: 1_000_000, maxRequestBytes: 2_000_000, maxOutputTokens: 4000, temperature: 0 })
  }

  protected override async invoke(input: VisionInput, operation: VisionRequestDescriptor['operation'], bounds: VisionBounds): Promise<unknown> {
    this.calls.push(input)
    return await this.reply(input, operation, bounds)
  }
}

async function fixture(t: TestContext, options: { reply?: VisionReply; vision?: Dependencies['vision']; unsplash?: GallerySession; crop?: Dependencies['crop']; cropApproved?: Dependencies['cropApproved']; builtinSamples?: BuiltinSourcingSampleStore; documentary?: boolean; scheduler?: Dependencies['scheduler']; cropStreamingStart?: Dependencies['cropStreamingStart']; cropStreamingAppend?: Dependencies['cropStreamingAppend']; cropStreamingReopen?: Dependencies['cropStreamingReopen']; cropStreamingClose?: Dependencies['cropStreamingClose'] } = {}) {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'curator-sourcing-')))
  const repository = new DomainRepository('profile', new MemoryDomainAdapter())
  const domain = new CuratorDomain('profile', repository)
  const files = new AssetFiles(join(root, 'storage'), { maxFileBytes: 1_000_000, maxPixels: 1_000_000, maxDimension: 1024, previewMaxDimension: 128, maxStorageBytes: 10_000_000 })
  const actor: DomainActor = { kind: 'human', id: 'owner', profileId: domain.profileId }
  const signal = new AbortController().signal
  const config = resolveConfig({})
  const vision = new FixtureVision(options.reply ?? (() => pass))
  const cropCalls: Parameters<Dependencies['crop']>[0][] = []
  // Auto-crop fixtures observe the streaming crop contract without a real batch engine.
  const streamingStarts: Parameters<NonNullable<Dependencies['cropStreamingStart']>>[0][] = []
  const streamingAppends: Parameters<NonNullable<Dependencies['cropStreamingAppend']>>[0][] = []
  const streamingReopens: string[] = [], streamingCloses: string[] = []
  const tasks = new SourcingTasks({
    domain, files, config: () => config, vision: options.vision ?? (async () => vision), unsplash: async () => { assert.ok(options.unsplash, 'Online fixtures must supply an isolated gallery session'); return options.unsplash },
    ...(options.builtinSamples ? { builtinSamples: options.builtinSamples } : {}),
    ...(options.cropApproved ? { cropApproved: options.cropApproved } : {}),
    ...(options.scheduler ? { scheduler: options.scheduler } : {}),
    async crop(input, owner, lifetime) {
      cropCalls.push(input)
      return options.crop ? await options.crop(input, owner, lifetime) : { runId: 'crop-batch' }
    },
    async cropStreamingStart(input, owner, lifetime, receipt) {
      streamingStarts.push(input)
      return options.cropStreamingStart ? await options.cropStreamingStart(input, owner, lifetime, receipt) : { runId: 'streaming-crop-batch' }
    },
    async cropStreamingAppend(input, owner, lifetime) {
      streamingAppends.push(input)
      return options.cropStreamingAppend ? await options.cropStreamingAppend(input, owner, lifetime) : { admitted: true }
    },
    async cropStreamingReopen(runId) {
      streamingReopens.push(runId)
      return options.cropStreamingReopen ? await options.cropStreamingReopen(runId) : true
    },
    async cropStreamingClose(runId) {
      streamingCloses.push(runId)
      await options.cropStreamingClose?.(runId)
    },
  })
  t.after(async () => {
    await tasks.dispose()
    await repository.close()
    await rm(root, { recursive: true, force: true })
  })
  if (options.documentary !== false) await repository.commit({ aggregateId: 'sourcing:skill:documentary', expectedRevision: 0, operationId: randomUUID(), request: {}, records: [], state: toJson(documentarySkill) })
  const dispatch = (...[operation, args]: PickDispatch) => tasks.dispatch(operation, args, actor, signal)
  async function settled(id: string): Promise<SourcingRun> {
    const deadline = performance.now() + 5000
    do {
      const { run } = runResponse.parse(await dispatch('sourcing-run-read', { id }))
      if (run.status !== 'running') return run
      await setImmediate()
    } while (performance.now() < deadline)
    assert.fail(`Sourcing run ${id} did not settle`)
  }
  return { root, repository, domain, files, actor, signal, config, vision, tasks, dispatch, cropCalls, streamingStarts, streamingAppends, streamingReopens, streamingCloses, settled }
}

type PickDispatch = [operation: Parameters<SourcingTasks['dispatch']>[0], args: Parameters<SourcingTasks['dispatch']>[1]]

async function image(width: number, height: number, background: string) {
  return await sharp({ create: { width, height, channels: 3, background } }).png().toBuffer()
}

async function local(root: string, name: string, bytes: Buffer) {
  const path = join(root, name)
  await writeFile(path, bytes)
  return { path, name }
}

async function pixels(bytes: Uint8Array | undefined) {
  assert.ok(bytes)
  return await sharp(bytes).raw().toBuffer({ resolveWithObject: true })
}

/** Low-entropy-free pixels whose lossless PNG stays large, so a byte budget can be exercised without huge dimensions.
 * @param size Square edge in pixels.
 * @returns A deterministic PNG buffer.
 */
async function noisyImage(size: number) {
  const raw = Buffer.alloc(size * size * 3)
  let seed = 12345
  const next = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const index = (y * size + x) * 3
      raw[index] = (x >> 1) + Math.round(next() * 24)
      raw[index + 1] = (y >> 1) + Math.round(next() * 24)
      raw[index + 2] = ((x + y) >> 2) + Math.round(next() * 24)
    }
  }
  return await sharp(raw, { raw: { width: size, height: size, channels: 3 } }).png().toBuffer()
}

test('saving and distilling a custom Skill use its current revision while deletion preserves existing run criteria', async t => {
  const revised = { ...documentarySkill.criteria, name: 'Independent documentary criteria', queries: ['daily life market'] }
  const distillation = { ...revised, subject: 'Market stalls and natural activity.' }
  const f = await fixture(t, { reply: (_input, operation) => operation === 'sourcing-distill' ? distillation : pass })
  const { skills } = skillsResponse.parse(await f.dispatch('sourcing-skills-list', {}))
  assert.deepEqual(skills, [...builtinSourcingSkills, documentarySkill])
  const { skill } = skillResponse.parse(await f.dispatch('sourcing-skill-save', { id: documentarySkill.id, revision: 1, criteria: revised }))
  assert.equal(skill.revision, 2)
  const sample = await local(f.root, 'sample.png', await image(80, 96, '#093a60'))
  const { skill: sampled } = skillResponse.parse(await f.dispatch('sourcing-skill-add-samples', { id: skill.id, revision: skill.revision, role: 'positive', files: [sample] }))
  assert.deepEqual(sampled.samples.map(item => ({ role: item.role, name: item.name })), [{ role: 'positive', name: 'sample.png' }])
  assert.deepEqual(await f.dispatch('sourcing-skill-distill', { id: skill.id, revision: sampled.revision }), { criteria: distillation })
  assert.equal(f.vision.calls[0]?.images[0]?.role, 'positive')
  const id = randomUUID()
  await f.dispatch('sourcing-run-start', { operationId: id, skillId: skill.id, query: revised.queries[0] ?? '', mode: 'local', files: [sample] })
  await assert.rejects(f.dispatch('sourcing-skill-save', { id: skill.id, revision: skill.revision, criteria: revised }), { code: 'revision-conflict' })
  await assert.rejects(f.dispatch('sourcing-skill-reset', { id: skill.id, revision: sampled.revision }), conflict)
  assert.deepEqual(await f.dispatch('sourcing-skill-delete', { id: skill.id, revision: sampled.revision }), { deleted: true })
  assert.deepEqual(skillsResponse.parse(await f.dispatch('sourcing-skills-list', {})).skills, builtinSourcingSkills)
  const run = await f.settled(id)
  assert.equal(run.status, 'complete')
  assert.deepEqual(run.skill, sampled)
  assert.partialDeepStrictEqual(f.vision.calls[1]?.usage, { criteria: revised })
})

type SourcingFixture = Awaited<ReturnType<typeof fixture>>
type SampleGroup = { role: 'positive' | 'negative'; grade?: 'S' | 'A'; prefix: string; count: number }

async function addSampleGroups(f: SourcingFixture, groups: readonly SampleGroup[]): Promise<SourcingSkill> {
  let skill = documentarySkill
  for (const { role, grade, prefix, count } of groups) {
    const savedCount = skill.samples.length
    const files = await Promise.all(Array.from({ length: count }, async (_, index) =>
      local(f.root, `${prefix}-${index + 1}.png`, await image(32 + savedCount + index, 40, '#15395f'))))
    const response = await f.dispatch('sourcing-skill-add-samples', { id: skill.id, revision: skill.revision, role, files, ...(grade === undefined ? {} : { grade }) })
    skill = skillResponse.parse(response).skill
  }
  return skill
}

async function distillationSamples(f: SourcingFixture, skill: SourcingSkill, budget: number) {
  f.config.limits.maxReferenceImages = budget
  const previousCalls = f.vision.calls.length
  assert.deepEqual(await f.dispatch('sourcing-skill-distill', { id: skill.id, revision: skill.revision }), { criteria: documentarySkill.criteria })
  assert.equal(f.vision.calls.length, previousCalls + 1)
  const request = f.vision.calls.at(-1)
  assert.ok(request)
  assert.ok(request.images.length <= budget)
  assert.equal(new Set(request.images.map(item => item.imageVersionId)).size, request.images.length)
  return request.images.map(({ imageVersionId, role, bytes }) => {
    const sample = skill.samples.find(item => item.imageId === imageVersionId)
    assert.ok(sample)
    assert.equal(role, sample.role)
    assert.ok(bytes?.length)
    return sample
  })
}

test('sample edits preserve legacy ungraded records, validate revisions and can change or clear grades', async t => {
  const f = await fixture(t)
  const original = await addSampleGroups(f, [
    { role: 'positive', prefix: 'legacy', count: 1 },
    { role: 'positive', grade: 'S', prefix: 'graded', count: 1 },
  ])
  const [legacySample, graded] = original.samples
  assert.ok(legacySample && graded)
  assert.equal(Object.hasOwn(legacySample, 'grade'), false)
  assert.equal(graded.grade, 'S')
  assert.deepEqual(skillsResponse.parse(await f.dispatch('sourcing-skills-list', {})).skills.find(item => item.id === documentarySkill.id), original)

  const key = { id: original.id, imageId: graded.imageId }
  const updated = skillResponse.parse(await f.dispatch('sourcing-skill-update-sample', { ...key, revision: original.revision, role: 'negative', grade: 'A' })).skill
  assert.equal(updated.revision, original.revision + 1)
  assert.deepEqual(updated.samples, [legacySample, { ...graded, role: 'negative', grade: 'A' }])
  await assert.rejects(f.dispatch('sourcing-skill-update-sample', { ...key, revision: original.revision, role: 'positive', grade: 'S' }), { code: 'revision-conflict' })
  assert.deepEqual(skillsResponse.parse(await f.dispatch('sourcing-skills-list', {})).skills.find(item => item.id === documentarySkill.id), updated)

  const cleared = skillResponse.parse(await f.dispatch('sourcing-skill-update-sample', { ...key, revision: updated.revision, grade: null })).skill
  assert.equal(cleared.revision, updated.revision + 1)
  assert.deepEqual(cleared.samples, [legacySample, { imageId: graded.imageId, name: graded.name, role: 'negative' }])
  assert.deepEqual(skillsResponse.parse(await f.dispatch('sourcing-skills-list', {})).skills.find(item => item.id === documentarySkill.id), cleared)
})

test('a library can retain more than sixteen samples and distillation spends its budget on the highest grades in each role', async t => {
  const f = await fixture(t, { reply: () => documentarySkill.criteria })
  f.config.limits.maxReferenceImages = 7
  const skill = await addSampleGroups(f, [
    { role: 'positive', prefix: 'positive-ungraded', count: 8 },
    { role: 'negative', prefix: 'negative-ungraded', count: 2 },
    { role: 'positive', grade: 'A', prefix: 'positive-a', count: 2 },
    { role: 'negative', grade: 'A', prefix: 'negative-a', count: 1 },
    { role: 'positive', grade: 'S', prefix: 'positive-s', count: 3 },
    { role: 'negative', grade: 'S', prefix: 'negative-s', count: 1 },
  ])
  assert.equal(skill.samples.length, 17)
  const atSeven = await distillationSamples(f, skill, 7)
  assert.deepEqual(atSeven.map(sample => sample.name).sort(), [
    'negative-a-1.png', 'negative-s-1.png', 'positive-a-1.png', 'positive-a-2.png', 'positive-s-1.png', 'positive-s-2.png', 'positive-s-3.png',
  ])
  assert.deepEqual(atSeven.filter(sample => sample.role === 'negative').map(sample => sample.grade), ['S', 'A'])

  const atFifteen = await distillationSamples(f, skill, 15)
  assert.equal(atFifteen.filter(sample => sample.role === 'negative').length, 4)
  const positive = atFifteen.filter(sample => sample.role === 'positive')
  assert.deepEqual(positive.map(sample => sample.grade), [
    'S', 'S', 'S', 'A', 'A', undefined, undefined, undefined, undefined, undefined, undefined,
  ])

  const atTwo = await distillationSamples(f, skill, 2)
  assert.deepEqual(atTwo.map(sample => [sample.role, sample.grade]).sort(), [['negative', 'S'], ['positive', 'S']])
  const atOne = await distillationSamples(f, skill, 1)
  assert.deepEqual(atOne.map(sample => [sample.role, sample.grade]), [['positive', 'S']])
  assert.deepEqual(skillsResponse.parse(await f.dispatch('sourcing-skills-list', {})).skills.find(item => item.id === documentarySkill.id), skill)
})

test('distillation fills otherwise unused capacity with negative samples and requires a positive example', async t => {
  const f = await fixture(t, { reply: () => documentarySkill.criteria })
  const skill = await addSampleGroups(f, [
    { role: 'negative', prefix: 'negative-ungraded', count: 2 },
    { role: 'negative', grade: 'A', prefix: 'negative-a', count: 2 },
    { role: 'positive', prefix: 'sole-positive', count: 1 },
    { role: 'negative', grade: 'S', prefix: 'negative-s', count: 1 },
  ])
  const selected = await distillationSamples(f, skill, 4)
  assert.deepEqual(selected.map(sample => sample.name).sort(), ['negative-a-1.png', 'negative-a-2.png', 'negative-s-1.png', 'sole-positive-1.png'])
  const positive = skill.samples.find(sample => sample.role === 'positive')
  assert.ok(positive)
  const changed = skillResponse.parse(await f.dispatch('sourcing-skill-update-sample', { id: skill.id, revision: skill.revision, imageId: positive.imageId, role: 'negative' })).skill
  await assert.rejects(f.dispatch('sourcing-skill-distill', { id: changed.id, revision: changed.revision }), conflict)
  assert.equal(f.vision.calls.length, 1)
})

test('historical reviews keep an unknown adaptation and active reviews require a concrete suggestion', async t => {
  assert.deepEqual(sourcingReviewSchema.parse(legacy), legacy)
  const invalid = [legacy, ...[
    { potential: 'new', hint: ready.hint }, { potential: 'ready', hint: '  ' },
    { ...ready, extra: true },
  ].map(adaptation => ({ ...legacy, adaptation }))]
  for (const output of invalid) assert.equal(sourcingReviewOutputSchema.safeParse(output).success, false)
  assert.deepEqual(sourcingReviewOutputSchema.parse({ ...pass, adaptation: { ...ready, hint: ` ${ready.hint} ` } }), pass)
  const f = await fixture(t, { reply: () => legacy })
  const source = await local(f.root, 'missing-hint.png', await image(80, 120, '#145239'))
  const id = randomUUID()
  await f.dispatch('sourcing-run-start', { operationId: id, skillId: documentarySkill.id, query: 'legacy response', mode: 'local', files: [source] })
  const [candidate] = (await f.settled(id)).candidates
  assert.ok(candidate)
  assert.partialDeepStrictEqual(candidate, { status: 'error', issue: 'vision-invalid-output' })
  await assert.rejects(f.dispatch('sourcing-handoff-crop', { id, operationId: randomUUID(), name: 'Batch', candidateIds: [candidate.id] }), conflict)
  const request = f.vision.calls[0]
  assert.ok(request)
  const schema = z.object({ required: z.array(z.string()), properties: z.object({ adaptation: z.object({ required: z.array(z.string()) }) }) }).parse(f.vision.describeOutputSchema(request, 'sourcing-review'))
  assert.ok(schema.required.includes('adaptation'))
  assert.deepEqual(schema.properties.adaptation.required.toSorted(), ['hint', 'potential'])
})

test('each attire gate takes precedence over adaptation and owner acceptance', () => {
  for (const adaptation of [ready, cropOutpaint, unsuitable]) {
    for (const rule of sourcingRuleIds) {
      for (const accepted of [false, true]) {
        assert.equal(sourcingStatus({ ...pass, adaptation, policy: { ...pass.policy, [rule]: violation } }, accepted), 'blocked')
        assert.equal(sourcingStatus({ ...pass, adaptation, policy: { ...pass.policy, [rule]: uncertain } }, accepted),
          adaptation.potential === 'unsuitable' ? 'style-rejected' : 'needs-review')
      }
    }
    assert.equal(sourcingStatus({ ...pass, adaptation, style: violation }, true), 'style-rejected')
    assert.equal(sourcingStatus({ ...pass, adaptation }, true), adaptation === unsuitable ? 'style-rejected' : 'passed')
  }
  // A definite style or feasibility rejection is decided even when attire stays unreadable.
  assert.equal(sourcingStatus({ ...pass, adaptation: unsuitable, style: uncertain }, true), 'style-rejected')
  assert.equal(sourcingStatus({ ...pass, adaptation: ready, style: uncertain }, false), 'needs-review')
  assert.equal(sourcingStatus({ ...pass, adaptation: ready, style: uncertain }, true), 'passed')
  assert.equal(sourcingStatus({ ...pass, adaptation: ready, style: violation, policy: { ...pass.policy, R2: uncertain } }, true), 'style-rejected')
})

test('reading a historical original preserves missing adaptation until its exact pixels are reviewed at handoff', async t => {
  const f = await fixture(t, { reply: () => ({ ...pass, adaptation: cropOutpaint }) })
  const file = await local(f.root, 'old-original.png', await image(80, 120, '#2e5464'))
  const id = randomUUID()
  await f.dispatch('sourcing-run-start', { operationId: id, skillId: documentarySkill.id, query: 'historical review', mode: 'local', files: [file] })
  await f.settled(id)
  const key = `sourcing:run:${id}`
  const manifest = f.repository.manifest(key)
  assert.ok(manifest)
  const state = z.looseObject({ candidates: z.array(z.record(z.string(), z.json())) }).parse(manifest.state)
  const historical = { ...state, candidates: state.candidates.map(candidate => ({ ...candidate, review: legacy })) }
  await f.repository.commit({ aggregateId: key, expectedRevision: manifest.revision, operationId: randomUUID(), request: {}, records: [], state: z.json().parse(historical) })
  const exact = f.vision.calls[0]?.images[0]
  assert.ok(exact)
  const admissionKey = `sourcing:review:${sourcingPolicyVersion}:original:${exact.digest}`
  const admission = f.repository.manifest(admissionKey)
  assert.ok(admission)
  await f.repository.commit({ aggregateId: admissionKey, expectedRevision: admission.revision, operationId: randomUUID(), request: {}, records: [], state: legacy })
  const [candidate] = (await f.settled(id)).candidates
  assert.ok(candidate)
  assert.deepEqual(candidate.review, legacy)
  await f.dispatch('sourcing-handoff-crop', { id, operationId: randomUUID(), name: 'Historical batch', candidateIds: [candidate.id] })
  assert.deepEqual(f.cropCalls[0]?.imageIds, [exact.imageVersionId])
  assert.deepEqual(f.vision.calls.map(call => call.images[0]?.digest), [exact.digest, exact.digest])
  assert.deepEqual(f.cropCalls[0]?.sourcingNotes, { [exact.imageVersionId]: cropOutpaint })
  assert.deepEqual((await f.settled(id)).candidates[0]?.review?.adaptation, cropOutpaint)
})

test('local review sends the exact selected pixels and an unreviewed or rule-blocked candidate cannot start a crop', async t => {
  let attempts = 0
  const f = await fixture(t, { crop: async () => {
    if (++attempts === 1) throw new Error('Crop receipt unavailable')
    return { runId: 'crop-batch' }
  }, reply: async input => {
    const { info } = await pixels(input.images[0]?.bytes)
    if (info.width === 90) return blocked
    if (info.width === 100) return { ...pass, policy: { ...pass.policy, R2: uncertain }, style: uncertain }
    if (info.width === 110) return { ...pass, style: uncertain, adaptation: cropOutpaint }
    return pass
  } })
  const bytes = await image(80, 120, '#164d73')
  const files = await Promise.all([
    local(f.root, 'passing.png', bytes), local(f.root, 'blocked.png', await image(90, 120, '#9f5326')),
    local(f.root, 'unclear-rule.png', await image(100, 120, '#387410')), local(f.root, 'unclear-style.png', await image(110, 120, '#11444c')),
  ])
  const id = randomUUID()
  await f.dispatch('sourcing-run-start', { operationId: id, skillId: documentarySkill.id, query: 'local image review', mode: 'local', files })
  const run = await f.settled(id)
  assert.equal(run.status, 'complete')
  assert.deepEqual(run.candidates.map(candidate => [candidate.status, candidate.reviewStage]), [
    ['passed', 'original'], ['blocked', 'original'], ['needs-review', 'original'], ['needs-review', 'original'],
  ])
  const [passing, rejected, unclearRule, unclearStyle] = run.candidates
  assert.ok(passing && rejected && unclearRule && unclearStyle)
  assert.equal(rejected.review?.policy.R1.evidence, violation.evidence)
  const exactCall = f.vision.calls.find(call => f.domain.authorizedImage(call.images[0]!.imageVersionId, f.actor).image.geometry.width === 80)
  const exact = exactCall?.images[0]
  assert.ok(exact?.bytes)
  assert.deepEqual((await pixels(exact.bytes)).data, (await pixels(bytes)).data)
  assert.equal(exact.digest, createHash('sha256').update(exact.bytes).digest('hex'))
  const requestId = exactCall?.requestId
  assert.ok(requestId)
  assert.partialDeepStrictEqual(f.repository.manifest(`sourcing:request:${requestId}`)?.state, {
    descriptor: { images: [{ imageVersionId: exact.imageVersionId, digest: exact.digest, role: 'original' }] }, result: pass,
  })
  for (const candidateId of [randomUUID(), rejected.id, unclearRule.id]) {
    await assert.rejects(f.dispatch('sourcing-candidate-decide', { id, candidateId }), conflict)
    await assert.rejects(f.dispatch('sourcing-handoff-crop', { id, operationId: randomUUID(), name: 'Batch', candidateIds: [candidateId] }), conflict)
  }
  const handoff = { id, operationId: randomUUID(), name: 'Batch', candidateIds: [passing.id, unclearStyle.id] }
  await assert.rejects(f.dispatch('sourcing-handoff-crop', { ...handoff, imageIds: [exact.imageVersionId] }), z.ZodError)
  assert.equal(f.cropCalls.length, 0)
  const decided = runResponse.parse(await f.dispatch('sourcing-candidate-decide', { id, candidateId: unclearStyle.id })).run
  assert.equal(decided.candidates.find(candidate => candidate.id === unclearStyle.id)?.status, 'passed')
  await assert.rejects(f.dispatch('sourcing-handoff-crop', handoff), /Crop receipt unavailable/)
  const reversed = { ...handoff, candidateIds: [unclearStyle.id, passing.id] }
  const receipt = sourcingHandoffSchema.parse(await f.dispatch('sourcing-handoff-crop', reversed))
  assert.equal(receipt.runId, 'crop-batch')
  assert.equal(receipt.count, 2)
  assert.deepEqual(await f.dispatch('sourcing-handoff-crop', handoff), receipt)
  await assert.rejects(f.dispatch('sourcing-handoff-crop', { ...handoff, name: 'Changed selection' }), conflict)
  assert.equal(f.cropCalls.length, 2)
  assert.deepEqual(f.cropCalls[0], f.cropCalls[1])
  const secondImage = f.vision.calls.find(call => f.domain.authorizedImage(call.images[0]!.imageVersionId, f.actor).image.geometry.width === 110)?.images[0]?.imageVersionId
  assert.ok(secondImage)
  assert.deepEqual(new Set(f.cropCalls[0]?.imageIds), new Set([exact.imageVersionId, secondImage]))
  assert.deepEqual(f.cropCalls[0]?.sourcingNotes, { [exact.imageVersionId]: ready, [secondImage]: cropOutpaint })
})

test('an exact original with a known violation stays blocked on a later sourcing run', async t => {
  let reply: SourcingReview = blocked
  const f = await fixture(t, { reply: () => reply })
  const bytes = await image(80, 120, '#2e5f88')
  const firstPath = await local(f.root, 'earlier.png', bytes)
  const secondPath = await local(f.root, 'later.png', bytes)
  const first = randomUUID(), second = randomUUID()
  await f.dispatch('sourcing-run-start', { operationId: first, skillId: documentarySkill.id, query: 'first pass', mode: 'local', files: [firstPath] })
  assert.equal((await f.settled(first)).candidates[0]?.status, 'blocked')
  reply = pass
  await f.dispatch('sourcing-run-start', { operationId: second, skillId: documentarySkill.id, query: 'second pass', mode: 'local', files: [secondPath] })
  const candidate = (await f.settled(second)).candidates[0]
  assert.ok(candidate)
  assert.equal(candidate.status, 'blocked')
  assert.deepEqual(candidate.review?.policy.R1, violation)
  await assert.rejects(f.dispatch('sourcing-handoff-crop', { id: second, operationId: randomUUID(), name: 'Batch', candidateIds: [candidate.id] }), conflict)
  assert.deepEqual(f.cropCalls, [])
})

const photo = {
  id: 'documentary-image', width: 120, height: 180, description: 'Fixture portrait',
  urls: { regular: 'https://images.unsplash.com/preview?size=regular', thumb: 'https://images.unsplash.com/preview?size=thumb' },
  links: { html: 'https://unsplash.com/photos/documentary-image', download_location: 'https://api.unsplash.com/photos/documentary-image/download?tracking=fixture' },
  user: { name: 'Fixture photographer', links: { html: 'https://unsplash.com/@fixture-photographer' } },
}

function json(value: unknown) { return { status: 200, bytes: Buffer.from(JSON.stringify(value)), headers: { 'content-type': 'application/json' } } }

function galleryPhoto(id = photo.id, premium = false): GalleryPhoto {
  return { id: brandString<GalleryPhotoId>(id), title: photo.description, width: photo.width, height: photo.height,
    thumbnailUrl: photo.urls.thumb, referenceUrl: photo.urls.regular, ...(!premium ? { originalUrl: 'https://images.unsplash.com/original' } : {}),
    pageUrl: `https://unsplash.com/photos/${id}`, photographer: photo.user.name, photographerUrl: photo.user.links.html, premium }
}

test('retrieval ranking preserves orientation before quality preferences without rejecting metadata', () => {
  const make = (id: string, photographer: string, overrides: Partial<GalleryPhoto> = {}) => ({ ...galleryPhoto(id), photographer, ...overrides })
  const items = [
    make('landscape', 'Landscape Author', { width: 180, height: 120, promoted: true, likes: 300 }),
    make('stock', 'Getty Images', { promoted: true, likes: 300 }),
    make('unrated', 'Author A'),
    make('ten', 'Author B', { likes: 10 }),
    make('fifty', 'Author C', { likes: 50 }),
    make('popular', 'Author D', { likes: 200 }),
    make('promoted', 'Author E', { promoted: true, likes: 0 }),
  ]
  assert.deepEqual(rankCandidates(items, 'portrait').map(item => item.id),
    ['promoted', 'popular', 'fifty', 'ten', 'unrated', 'stock', 'landscape'])
  assert.equal(items[0]?.id, 'landscape')
  assert.equal(rankCandidates(items, 'portrait').length, items.length)
})

test('retrieval ranking defers the third photo of one author behind another author', () => {
  const items = ['a1', 'a2', 'a3', 'b1'].map((id, index) => ({ ...galleryPhoto(id), photographer: index === 3 ? 'Bob' : 'Alice', likes: 200 }))
  assert.deepEqual(rankCandidates(items, undefined).map(item => item.id), ['a1', 'b1', 'a2', 'a3'])
  // Two photos already reviewed for this author in the saved run exhaust the allowance before the new batch.
  assert.deepEqual(rankCandidates(items, undefined, ['Alice', 'Alice']).map(item => item.id), ['b1', 'a1', 'a2', 'a3'])
})

test('retrieval ranking rotates photographers only within equal quality and keeps unranked source order stable', () => {
  const items = [
    { ...galleryPhoto('a1'), photographer: 'Alice', likes: 200 },
    { ...galleryPhoto('a2'), photographer: 'Alice', likes: 210 },
    { ...galleryPhoto('b1'), photographer: 'Bob', likes: 250 },
    { ...galleryPhoto('c1'), photographer: 'Carol', likes: 200 },
    { ...galleryPhoto('b2'), photographer: 'Bob', likes: 200 },
    { ...galleryPhoto('d1'), photographer: 'Dana', likes: 50 },
  ]
  assert.deepEqual(rankCandidates(items, undefined).map(item => item.id), ['a1', 'b1', 'c1', 'a2', 'b2', 'd1'])
  const metadataAbsent = ['one', 'two', 'three'].map(id => galleryPhoto(id))
  assert.deepEqual(rankCandidates(metadataAbsent, 'portrait'), metadataAbsent)
})

function isolatedSession(hasAccount = false): GallerySession {
  return { api: new UnsplashApi({ async request() { assert.fail('Unexpected gallery transport request') } }),
    media: { async request() { assert.fail('Unexpected media request') } }, accountIdentity: hasAccount ? 'fixture-account' : 'public', hasAccount }
}

for (const { status, originalReview } of [
  { status: 'blocked', originalReview: blocked },
  { status: 'style-rejected', originalReview: { ...pass, adaptation: unsuitable } },
]) test(`Unsplash preview approval cannot admit an original reviewed as ${status}`, async t => {
  const preview = await image(60, 90, '#224b55'), original = await image(120, 180, '#ac6a41')
  const session = isolatedSession(), item = galleryPhoto()
  t.mock.method(session.api, 'photos', async () => ({ items: [item], nextCursor: null }))
  const grants = t.mock.method(session.api, 'download', async () => { assert.fail('Free originals use their public URL') })
  const requests: [string, HttpRequest][] = []
  t.mock.method(session.media, 'request', async (url: string, request: HttpRequest) => {
    requests.push([url, request])
    assert.ok(url === item.referenceUrl || url === item.originalUrl)
    return { status: 200, bytes: url === item.originalUrl ? original : preview, headers: { 'content-type': 'image/png' } }
  })
  const f = await fixture(t, { unsplash: session, reply: input => input.images[0]?.role === 'preview' ? pass : originalReview })
  const id = randomUUID()
  await f.dispatch('sourcing-run-start', { operationId: id, skillId: documentarySkill.id, query: 'street portrait', mode: 'unsplash-api' })
  const run = await f.settled(id)
  assert.equal(run.status, 'complete')
  const candidate = run.candidates[0]
  assert.ok(candidate)
  assert.partialDeepStrictEqual(candidate, { status: 'passed', reviewStage: 'preview', preview: galleryPreviewPath(item.thumbnailUrl), photographer: item.photographer, photographerUrl: item.photographerUrl, photoUrl: item.pageUrl })
  assert.equal(requests.length, 1)
  const operationId = randomUUID()
  await assert.rejects(f.dispatch('sourcing-handoff-crop', { id, operationId, name: 'Batch', candidateIds: [candidate.id] }), conflict)
  const after = (await f.settled(id)).candidates[0]
  assert.partialDeepStrictEqual(after, { status, reviewStage: 'original', review: originalReview })
  await assert.rejects(f.dispatch('sourcing-candidate-decide', { id, candidateId: candidate.id }), conflict)
  await assert.rejects(f.dispatch('sourcing-handoff-crop', { id, operationId, name: 'Batch', candidateIds: [candidate.id] }), conflict)
  assert.doesNotMatch(JSON.stringify(after), /download_location|fixture-access-key|fixture-image-token/u)
  assert.deepEqual(f.cropCalls, [])
  assert.deepEqual(requests.map(([url, request]) => [url, request.method, request.headers?.authorization, request.maxRedirects]), [
    [item.referenceUrl, 'GET', undefined, f.config.limits.maxRedirects],
    [item.originalUrl, 'GET', undefined, f.config.limits.maxRedirects],
  ])
  assert.equal(grants.mock.callCount(), 0)
  assert.deepEqual(f.vision.calls.map(input => input.images[0]?.role), ['preview', 'original'])
  assert.deepEqual((await pixels(f.vision.calls[0]?.images[0]?.bytes)).data, (await pixels(preview)).data)
  assert.deepEqual((await pixels(f.vision.calls[1]?.images[0]?.bytes)).data, (await pixels(original)).data)
})

test('public Unsplash search needs no API credential and resumes the saved gallery cursor', async t => {
  const session = isolatedSession(), first = galleryPhoto(), second = galleryPhoto('next-photo')
  const listing = t.mock.method(session.api, 'photos', async (scope: GalleryPhotoScope, cursor: string | null) => {
    assert.deepEqual(scope, { kind: 'search', query: 'street portrait', orientation: 'portrait', plus: 'none', orderBy: 'latest' })
    if (cursor === null) return { items: [first], nextCursor: 'fixture-next-cursor' }
    assert.equal(cursor, 'fixture-next-cursor')
    return { items: [first, second], nextCursor: null }
  })
  const bytes = await image(60, 90, '#224b55')
  t.mock.method(session.media, 'request', async () => ({ status: 200, bytes, headers: { 'content-type': 'image/png' } }))
  const f = await fixture(t, { unsplash: session })
  f.config.source.unsplash.searchOrderBy = 'latest'
  assert.equal(f.config.source.unsplash.accounts.length, 0)
  assert.deepEqual(Object.keys(z.record(z.string(), z.json()).parse(await f.dispatch('sourcing-skills-list', {}))), ['skills', 'nextQueries'])
  const id = randomUUID()
  await f.dispatch('sourcing-run-start', { operationId: id, skillId: documentarySkill.id, query: 'street portrait', mode: 'unsplash-api' })
  let run = await f.settled(id)
  assert.equal(run.status, 'complete')
  assert.equal(run.hasMore, true)
  assert.equal(run.candidates.length, 1)
  const saved = z.object({ nextCursor: z.string(), candidates: z.array(z.object({ galleryPhoto: z.unknown(), photo: z.unknown().optional() })) }).parse(f.repository.manifest(`sourcing:run:${id}`)?.state)
  assert.equal(saved.nextCursor, 'fixture-next-cursor')
  const { width: _width, height: _height, ...snapshot } = first
  assert.deepEqual(saved.candidates[0]?.galleryPhoto, snapshot)
  assert.equal(saved.candidates[0]?.photo, undefined)
  await f.dispatch('sourcing-run-more', { id })
  run = await f.settled(id)
  assert.equal(run.status, 'complete')
  assert.equal(run.hasMore, false)
  assert.equal(run.candidates.length, 2)
  assert.deepEqual(listing.mock.calls.map(call => call.arguments[1]), [null, 'fixture-next-cursor'])
  await assert.rejects(f.dispatch('sourcing-run-more', { id }), conflict)
})

for (const premium of [false, true]) test(`gallery account downloads ${premium ? 'premium' : 'missing-original'} candidates through a bounded grant`, async t => {
  const session = isolatedSession(true), original = galleryPhoto('account-photo', premium)
  const { originalUrl: _originalUrl, ...item } = original
  const originalUrl = premium ? 'https://plus.unsplash.com/premium-original' : 'https://images.unsplash.com/granted-original'
  const listing = t.mock.method(session.api, 'photos', async (scope: GalleryPhotoScope) => {
    assert.deepEqual(scope, { kind: 'search', query: 'street portrait', orientation: 'portrait' })
    return { items: [item], nextCursor: null }
  })
  const grant = t.mock.method(session.api, 'download', async (id: string, bounds: RequestBounds, referenceUrl?: string) => {
    assert.equal(id, item.id)
    assert.equal(referenceUrl, item.referenceUrl)
    assert.ok(bounds.signal)
    return originalUrl
  })
  const preview = await image(60, 90, '#224b55'), bytes = await image(120, 180, '#ac6a41')
  const media = t.mock.method(session.media, 'request', async (url: string, request: HttpRequest) => {
    assert.ok(url === item.referenceUrl || url === originalUrl)
    assert.equal(request.method, 'GET')
    return { status: 200, bytes: url === originalUrl ? bytes : preview, headers: { 'content-type': 'image/png' } }
  })
  const f = await fixture(t, { unsplash: session })
  const id = randomUUID()
  await f.dispatch('sourcing-run-start', { operationId: id, skillId: documentarySkill.id, query: 'street portrait', mode: 'unsplash-api' })
  const candidate = (await f.settled(id)).candidates[0]
  assert.equal(candidate?.status, 'passed')
  assert.ok(candidate)
  const receipt = sourcingHandoffSchema.parse(await f.dispatch('sourcing-handoff-crop', { id, operationId: randomUUID(), name: 'Account batch', candidateIds: [candidate.id] }))
  assert.equal(receipt.count, 1)
  assert.equal(listing.mock.callCount(), 1)
  assert.equal(grant.mock.callCount(), 1)
  assert.deepEqual(media.mock.calls.map(call => call.arguments[0]), [item.referenceUrl, originalUrl])
  assert.deepEqual(f.vision.calls.map(input => input.images[0]?.role), ['preview', 'original'])
  assert.equal(f.cropCalls.length, 1)
})

test('source access checks fail a search without retrying or starting media review', async t => {
  const session = isolatedSession()
  const listing = t.mock.method(session.api, 'photos', async () => { throw new MediaError('source-access-check', 'gallery', false, 'The source requires an access check.', 'Open the gallery and complete the check.') })
  const f = await fixture(t, { unsplash: session })
  const id = randomUUID()
  await f.dispatch('sourcing-run-start', { operationId: id, skillId: documentarySkill.id, query: 'street portrait', mode: 'unsplash-api' })
  const run = await f.settled(id)
  assert.equal(run.status, 'error')
  assert.equal(run.issue, 'source-access-check')
  assert.deepEqual(run.candidates, [])
  assert.equal(listing.mock.callCount(), 1)
  assert.equal(f.vision.calls.length, 0)
})

test('historical official candidates refresh through gallery photo lookup and missing cursors reject more', async t => {
  const session = isolatedSession(), item = galleryPhoto()
  t.mock.method(session.api, 'photos', async () => ({ items: [item], nextCursor: 'fixture-next-cursor' }))
  const lookup = t.mock.method(session.api, 'photo', async (id: string) => { assert.equal(id, photo.id); return item })
  const preview = await image(60, 90, '#224b55'), original = await image(120, 180, '#ac6a41')
  t.mock.method(session.media, 'request', async (url: string) => ({ status: 200, bytes: url === item.originalUrl ? original : preview, headers: { 'content-type': 'image/png' } }))
  const f = await fixture(t, { unsplash: session }), id = randomUUID()
  await f.dispatch('sourcing-run-start', { operationId: id, skillId: documentarySkill.id, query: 'street portrait', mode: 'unsplash-api' })
  const candidate = (await f.settled(id)).candidates[0]
  assert.ok(candidate)
  const key = `sourcing:run:${id}`, manifest = f.repository.manifest(key)
  assert.ok(manifest)
  const state = z.looseObject({ candidates: z.array(z.record(z.string(), z.json())) }).parse(manifest.state)
  const { nextCursor: _cursor, searchState: _searchState, ...historical } = state
  const legacyState = { ...historical, candidates: state.candidates.map(({ galleryPhoto: _gallery, ...entry }) => ({ ...entry, photo })) }
  await f.repository.commit({ aggregateId: key, expectedRevision: manifest.revision, operationId: randomUUID(), request: {}, records: [], state: toJson(legacyState) })
  await assert.rejects(f.dispatch('sourcing-run-more', { id }), conflict)
  await f.dispatch('sourcing-handoff-crop', { id, operationId: randomUUID(), name: 'Legacy batch', candidateIds: [candidate.id] })
  assert.equal(lookup.mock.callCount(), 1)
  assert.equal(f.cropCalls.length, 1)
  assert.deepEqual(f.vision.calls.map(input => input.images[0]?.role), ['preview', 'original'])
})

test('the official Unsplash client rejects off-origin photo links and tracked original URLs', async () => {
  const bounds = { maxBytes: 1_000_000, timeoutMs: 1000, maxRedirects: 3 }
  let searchResult: unknown = { ...photo, links: { ...photo.links, download_location: 'https://other.example/photos/documentary-image/download' } }
  let mediaCalled = false
  const api = new UnsplashOfficialApi('fixture-access-key', { async request(url) {
    return new URL(url).pathname === '/search/photos'
      ? json({ total_pages: 1, results: [searchResult] })
      : json({ url: 'https://other.example/original.png' })
  } }, { async request() { mediaCalled = true; throw new Error('Unexpected media request') } })
  await assert.rejects(api.search('portrait', 1, 1, bounds), z.ZodError)
  searchResult = photo
  const [item] = (await api.search('portrait', 1, 1, bounds)).results
  assert.ok(item)
  await assert.rejects(api.original(item, bounds, bounds), z.ZodError)
  assert.equal(mediaCalled, false)
})

test('passing an original does not admit a final rendition with its own visible violation', async t => {
  const f = await fixture(t, { reply: input => input.images[0]?.role === 'final' ? blocked : pass })
  const sourceBytes = await image(160, 240, '#245663')
  const source = await local(f.root, 'source.png', sourceBytes)
  const id = randomUUID()
  await f.dispatch('sourcing-run-start', { operationId: id, skillId: documentarySkill.id, query: 'local portrait', mode: 'local', files: [source] })
  const run = await f.settled(id)
  assert.equal(run.candidates[0]?.status, 'passed')
  const sourceIdentity = f.vision.calls[0]?.images[0]?.imageVersionId
  assert.ok(sourceIdentity)
  await f.tasks.enforce('original', f.domain.authorizedImage(sourceIdentity, f.actor).image, f.actor, f.signal)
  const finalBytes = await sharp(sourceBytes).extract({ left: 40, top: 30, width: 80, height: 140 }).png().toBuffer()
  const { image: final, records } = importedRecords(f.actor.profileId, f.actor, await f.files.importBytes(finalBytes, 'image/png'), { kind: 'local-import', description: 'Fixture final rendition' }, 'bytes-allowed')
  await f.repository.commit({ aggregateId: 'final-rendition', expectedRevision: 0, operationId: randomUUID(), request: {}, records, state: {} })
  await assert.rejects(f.tasks.enforce('final', final, f.actor, f.signal), conflict)
  await assert.rejects(f.tasks.enforce('final', final, f.actor, f.signal), conflict)
  assert.deepEqual(f.vision.calls.map(input => input.images[0]?.role), ['original', 'final'])
  const checked = f.vision.calls[1]?.images[0]
  assert.equal(checked?.imageVersionId, final.id)
  assert.equal(checked?.digest, final.blob.digest)
  assert.deepEqual((await pixels(checked?.bytes)).data, (await pixels(finalBytes)).data)
})

async function sourcingGallery(root: string) {
  const cases = [
    { name: 'Portrait', width: 2400, height: 4000, color: '#536f53', review: pass },
    { name: 'Landscape', width: 2400, height: 1600, color: '#426548', review: { ...pass, adaptation: cropOutpaint } },
    { name: 'Truncated', width: 320, height: 320, color: '#802878', review: { ...pass, adaptation: unsuitable } },
    { name: 'Attire', width: 300, height: 400, color: '#795087', review: { ...blocked, adaptation: cropOutpaint } },
  ]
  const entries = await Promise.all(cases.map(async ({ name, width, height, color, review }) => {
    const bytes = await image(width, height, color)
    const previewWidth = width / 10, previewHeight = height / 10
    const preview = await sharp(bytes).resize(previewWidth, previewHeight).png().toBuffer()
    const id = `fixture-${name.toLowerCase()}`
    const item = { ...photo, id, description: name, width, height,
      urls: { regular: `https://images.unsplash.com/${id}/preview`, thumb: `https://images.unsplash.com/${id}/thumb` },
      links: { html: `https://unsplash.com/photos/${id}`, download_location: `https://api.unsplash.com/photos/${id}/download` },
    }
    return { file: await local(root, `${name}.png`, bytes), bytes, preview, previewWidth, previewHeight, item, review, originalUrl: `https://images.unsplash.com/${id}/original` }
  }))
  const downloads: string[] = []
  const api = new UnsplashApi({ async request(path) {
    assert.equal(path, '/search/photos')
    return { total_pages: 1, results: entries.map(entry => ({ ...entry.item,
      urls: { small: entry.item.urls.thumb, regular: entry.item.urls.regular, raw: entry.originalUrl },
      user: { name: entry.item.user.name, username: 'fixture-photographer' },
    })) }
  } })
  const media: HttpClient = { async request(url) {
    const entry = entries.find(row => row.item.urls.regular === url || row.originalUrl === url)
    assert.ok(entry)
    if (url === entry.originalUrl) downloads.push(entry.item.id)
    return { status: 200, bytes: url === entry.originalUrl ? entry.bytes : entry.preview, headers: { 'content-type': 'image/png' } }
  } }
  const session: GallerySession = { api, media, accountIdentity: 'public', hasAccount: false }
  const vision = new FixtureVision(async input => {
    const frame = input.images[0]
    assert.ok(frame?.bytes)
    if (frame.role === 'final') return blocked
    const { width, height } = await sharp(frame.bytes).metadata()
    const entry = entries.find(row => frame.role === 'preview'
      ? row.previewWidth === width && row.previewHeight === height
      : row.item.width === width && row.item.height === height)
    assert.ok(entry)
    return frame.role === 'preview' && entry.review.adaptation === cropOutpaint
      ? { ...entry.review, adaptation: { ...cropOutpaint, hint: 'Verify the upper edge in the original before extending it.' } } : entry.review
  })
  return { entries, session, downloads, vision }
}

for (const mode of ['local', 'unsplash-api'] as const) test(`a saved Skill selects ${mode} candidates and carries original suggestions through crop and re-review`, { timeout: 120_000 }, async t => {
  const f = await serviceFixture()
  f.service.config.wallpaper.decision = wallpaperDecisionSettingsSchema.parse({ enabled: false })
  f.service.config.wallpaper.repairPolicy = { version: 'subject-repair-v1', mode: 'preserve', maxRepeatedDefects: 2 }
  await f.service.initialize()

  const signal = t.signal
  const config = () => f.service.config
  const engine = new RunEngine(f.repository, f.jobs)
  const workflowDependencies = { files: f.files, engine, config, ...f.providers, skill: () => ({ id: 'sourcing-fixture', content: 'Preserve the original subject.' }) }
  const wallpaper = new WallpaperWorkflows({ ...workflowDependencies, domain: f.domain })
  const { entries, session, downloads, vision } = await sourcingGallery(f.root)
  let direct: DirectCropTasks
  const sourcing = new SourcingTasks({ domain: f.domain, files: f.files, config, vision: async () => vision, unsplash: async () => session,
    crop: (input, actor, lifetime) => direct.startSourcing(input, actor, lifetime),
  })
  direct = new DirectCropTasks({ domain: f.domain, files: f.files, engine, config, wallpaper,
    stop: async () => { assert.fail('The completed batch does not need to stop.') },
    reviewSourcing: (stage, version, actor, lifetime) => sourcing.enforce(stage, version, actor, lifetime),
  })
  t.after(async () => { await sourcing.dispose(); await engine.dispose(); await f.cleanup() })

  f.http.request = async (_url, request) => {
    const envelope = z.object({ messages: z.array(z.object({ role: z.string(), content: z.union([z.string(), z.array(z.object({ text: z.string().optional() }))]) })) }).parse(JSON.parse(Buffer.from(request.body ?? []).toString('utf8')))
    const content = envelope.messages.find(message => message.role === 'user')?.content
    assert.ok(Array.isArray(content))
    const descriptor = JSON.parse(content[0]?.text ?? '{}')
    const input = z.object({ input: z.object({ operation: z.enum(['wallpaper-plan', 'wallpaper-review']), images: z.array(z.object({ imageVersionId: z.string(), role: z.string() })) }) }).parse(descriptor).input
    const source = input.images.find(item => item.role === 'wallpaper-original') ?? input.images[0]
    assert.ok(source)
    let reply: object
    if (input.operation === 'wallpaper-plan') {
      reply = { version: 1, imageVersionId: source.imageVersionId, mode: 'single', subject: 'Fixture subject', evidence: 'The fixture provides a centered subject.', priorities: [], anchors: [], truncations: [], uncertainties: [], regions: [{ name: 'Whole subject', role: 'subject', rect: { x: 0.35, y: 0.5, width: 0.3, height: 0.2 } }, { name: 'Identity', role: 'critical', rect: { x: 0.45, y: 0.56, width: 0.05, height: 0.04 } }], reason: 'The subject fits the safe area.', editPrompt: 'Continue the uniform muted green background from the supplied original; preserve the protected subject and identity pixels, match the existing lighting and texture, and keep transitions continuous without inventing new objects or detail.' }
    } else {
      const final = input.images.find(item => item.role === 'actual-wallpaper')
      assert.ok(final)
      const satisfied = { result: 'satisfied', reason: 'Scripted quality check for the supplied image.' }
      const checks = Object.fromEntries([...wallpaperReviewKeys, 'clarity'].map(key => [key, satisfied]))
      reply = { reviewVersion: 'wallpaper-review-source-v1', subject: 'Fixture subject', checks, issues: [], styleResults: [], subjectIntegrity: { mode: 'single', source: { extent: 'complete', reason: satisfied.reason, imageVersionId: source.imageVersionId }, output: { extent: 'complete', reason: satisfied.reason, imageVersionId: final.imageVersionId }, task: satisfied } }
    }
    const result = wallpaperFixtureResponse(descriptor, reply)
    return json({ choices: [{ message: { content: JSON.stringify(result) }, finish_reason: 'stop' }] })
  }

  const id = randomUUID()
  const dispatch = (...[operation, args]: PickDispatch) => sourcing.dispatch(operation, args, f.actor, signal)
  await f.repository.commit({ aggregateId: 'sourcing:skill:documentary', expectedRevision: 0, operationId: randomUUID(), request: {}, records: [], state: toJson(documentarySkill) })
  const criteria = { ...documentarySkill.criteria, name: 'Fixture street photography', queries: ['street photography'] }
  const { skill } = skillResponse.parse(await dispatch('sourcing-skill-save', { id: documentarySkill.id, revision: 1, criteria }))
  const { skill: sampled } = skillResponse.parse(await dispatch('sourcing-skill-add-samples', { id: skill.id, revision: skill.revision, role: 'positive', grade: 'S', files: [entries[0]!.file] }))
  await dispatch('sourcing-run-start', { operationId: id, skillId: sampled.id, query: criteria.queries[0]!, mode, ...(mode === 'local' ? { files: entries.map(entry => entry.file) } : {}) })
  let run: SourcingRun
  do {
    signal.throwIfAborted()
    await setImmediate()
    run = runResponse.parse(await dispatch('sourcing-run-read', { id })).run
  } while (run.status === 'running')
  assert.equal(run.status, 'complete', JSON.stringify(run))
  assert.deepEqual(run.skill, sampled)
  assert.equal(run.candidates.length, entries.length)
  for (const [index, status] of ['passed', 'passed', 'style-rejected', 'blocked'].entries()) {
    const entry = entries[index]!
    const candidate = run.candidates.find(row => row.name === (mode === 'local' ? entry.file.name : entry.item.description))
    assert.ok(candidate)
    assert.equal(candidate.status, status)
    assert.equal(candidate.review?.adaptation?.potential, entry.review.adaptation.potential)
    if (status !== 'passed') await assert.rejects(dispatch('sourcing-handoff-crop', { id, name: 'Rejected batch', operationId: randomUUID(), candidateIds: [candidate.id] }), conflict)
  }
  const selected = run.candidates.filter(row => row.status === 'passed').map(row => row.id)
  const handoff = { id, operationId: randomUUID(), name: 'Sourced batch', candidateIds: selected }
  const receipt = sourcingHandoffSchema.parse(await dispatch('sourcing-handoff-crop', handoff))
  const { runId } = receipt
  assert.deepEqual(await dispatch('sourcing-handoff-crop', { ...handoff, candidateIds: [...selected].reverse() }), receipt)
  assert.deepEqual(downloads.sort(), mode === 'local' ? [] : ['fixture-landscape', 'fixture-portrait'])
  await f.jobs.drain()
  const batch = f.domain.require('run', runId)
  assert.equal(specOf(batch).fixed.sourcingPolicy, sourcingPolicyVersion)
  const state = wallpaperStateSchema.parse(dataOf(batch).checkpoint.wallpaper)
  assert.equal(state.items.length, 2)
  const expectedNotes: Record<string, SourcingAdaptation> = {}
  for (const entry of entries.slice(0, 2)) {
    const original = vision.calls.map(call => call.images[0]).find(frame => frame?.role === 'original' && frame.digest === createHash('sha256').update(entry.bytes).digest('hex'))
    assert.ok(original)
    assert.ok(state.items.some(row => row.imageVersionId === original.imageVersionId))
    expectedNotes[original.imageVersionId] = entry.review.adaptation
  }
  assert.deepEqual(specOf(batch).fixed.sourcingNotes, expectedNotes)
  assert.deepEqual(wallpaperViewSchema.parse(await f.action('wallpaper-read', { sourceRunId: runId })).sourcingNotes, expectedNotes)
  const item = state.items.find(row => expectedNotes[row.imageVersionId]?.potential === 'ready')
  assert.equal(item?.status, 'passed', JSON.stringify(item))
  const source = entries[0]!.file
  await assert.rejects(direct.startSourcing({ operationId: randomUUID(), name: 'Foreign suggestion', imageIds: [item.imageVersionId], sourcingNotes: { foreign: ready } }, f.actor, signal), z.ZodError)
  await assert.rejects(direct.replace({ runId, imageVersionId: item.imageVersionId, operationId: randomUUID(), file: source }, f.actor, signal), conflict)
  const outputId = item.attempts.at(-1)?.outputId
  assert.ok(outputId)
  const final = f.domain.require('imageVersion', outputId)
  await assert.rejects(direct.approvedFile(runId, item.imageVersionId, f.actor, signal), { ...conflict, stage: 'sourcing' })
  const checked = vision.calls.at(-1)?.images[0]
  assert.equal(checked?.role, 'final')
  assert.equal(checked.imageVersionId, final.id)
  assert.equal(checked.digest, final.blob.digest)
  assert.ok(checked.bytes)
  assert.deepEqual(Buffer.from(checked.bytes), await f.files.read(final.blob))

  const followup = { runId, operationId: randomUUID(), review: { outputId } }
  const continued = await wallpaper.continue(followup, f.actor)
  await f.jobs.drain()
  assert.deepEqual(await wallpaper.continue(followup, f.actor), continued)
  assert.notEqual(continued.runId, runId)
  const reopenedDomain = new CuratorDomain(f.profileId, new DomainRepository(f.profileId, f.adapter))
  const rereader = new WallpaperWorkflows({ ...workflowDependencies, domain: reopenedDomain })
  const reread = wallpaperViewSchema.parse(rereader.read(runId, f.actor, 0, 10, undefined, continued.runId))
  assert.equal(reread.runId, continued.runId)
  assert.deepEqual(reread.sourcingNotes, expectedNotes)
  async function seedRunWithoutNotes(id: string) {
    const run = f.domain.require('run', id), spec = specOf(run)
    const { sourcingNotes: _notes, ...fixed } = spec.fixed
    const saved = { kind: spec.kind, config: spec.config, input: spec.input, fixed }
    const aggregateId = `run:${id}`, manifest = f.repository.manifest(aggregateId)
    assert.ok(manifest)
    await f.repository.commit({ aggregateId, expectedRevision: manifest.revision, operationId: randomUUID(), request: {},
      records: [{ ...run, spec: toJson({ ...saved, specDigest: contentDigest(saved) }) }], state: manifest.state })
  }
  await seedRunWithoutNotes(continued.runId)
  const continuedView = () => f.action('wallpaper-read', { sourceRunId: runId, runId: continued.runId })
  const inherited = wallpaperViewSchema.parse(await continuedView())
  assert.equal(inherited.runId, continued.runId)
  assert.deepEqual(inherited.sourcingNotes, expectedNotes)
  await seedRunWithoutNotes(runId)
  assert.equal(wallpaperViewSchema.parse(await continuedView()).sourcingNotes, undefined)
  const original = f.domain.require('imageVersion', item.imageVersionId)
  assert.ok(f.repository.manifest(sourcingImageManifestKey(original.id)))
  const other = await local(f.root, 'direct-original.png', await image(2400, 4000, '#42655e'))
  const ordinary = await direct.start({ operationId: randomUUID(), name: 'Ordinary batch', source: { kind: 'local', files: [other] } }, f.actor, signal)
  await f.jobs.drain()
  assert.equal(wallpaperViewSchema.parse(await f.action('wallpaper-read', { sourceRunId: ordinary.runId })).sourcingNotes, undefined)
  const ordinaryItem = wallpaperStateSchema.parse(dataOf(f.domain.require('run', ordinary.runId)).checkpoint.wallpaper).items[0]
  assert.ok(ordinaryItem)
  await assert.rejects(wallpaper.continue({ runId: ordinary.runId, operationId: randomUUID(), imageAction: {
    action: 'replace', imageVersionId: ordinaryItem.imageVersionId, replacementId: original.id,
  } }, f.actor), { ...conflict, stage: 'wallpaper-image-action' })
  const replacement = await direct.replace({ runId: ordinary.runId, imageVersionId: ordinaryItem.imageVersionId, operationId: randomUUID(), file: source }, f.actor, signal)
  await f.jobs.drain()
  const replacementItem = wallpaperStateSchema.parse(dataOf(f.domain.require('run', replacement.runId)).checkpoint.wallpaper).items[0]
  assert.ok(replacementItem)
  const copied = f.domain.require('imageVersion', replacementItem.imageVersionId)
  assert.notEqual(copied.id, original.id)
  assert.equal(copied.blob.digest, original.blob.digest)
  assert.equal(f.repository.manifest(sourcingImageManifestKey(copied.id)), undefined)
})


test('built-in sourcing library includes warm human life and sports human moments with S/A remote image links without profile writes', async t => {
  const f = await fixture(t, { documentary: false })
  const { skills } = skillsResponse.parse(await f.dispatch('sourcing-skills-list', {}))
  assert.deepEqual(skills.map(skill => [skill.id, skill.samples.length]), [
    ['warm-human-life', 49],
    ['sports-human-moments', 48],
  ])
  const human = skills[0]!, sports = skills[1]!
  assert.equal(new Set(human.samples.map(sample => sample.imageId)).size, 49)
  assert.equal(human.samples.filter(sample => sample.grade === 'S').length, 16)
  assert.equal(human.samples.filter(sample => sample.grade === 'A').length, 33)
  assert.equal(new Set(sports.samples.map(sample => sample.imageId)).size, 48)
  assert.equal(sports.samples.filter(sample => sample.grade === 'S').length, 16)
  assert.equal(sports.samples.filter(sample => sample.grade === 'A').length, 32)
  const samples = skills.flatMap(skill => skill.samples)
  const distinctIds = new Set(samples.map(sample => sample.imageId))
  assert.equal(samples.length, 97)
  assert.equal(distinctIds.size, 97)
  assert.ok(samples.every(sample => sample.role === 'positive'))
  for (let index = 1; index <= 9; index++) assert.equal(human.samples.find(sample => sample.name === `P${index}.jpg`)?.grade, 'A')
  assert.equal(human.criteria.queries[0], 'sunlit candid family lifestyle portrait warm natural light')
  assert.deepEqual(human.samples.slice(0, 4).map(sample => sample.imageId), [
    'builtin-sample:b211695d05858691b1a9151c87640d4eafac64b39698ea44b67ca5a718cf0597',
    'builtin-sample:72f1ab5c7f33ff4e502da75e80d45ba66982efaee7c0141fd53d90910a7b5a3e',
    'builtin-sample:83be08f1f90455a0838bc426ac7b75a5bf6bbde45d100216fcc224d50538cd8d',
    'builtin-sample:440d85cfe87ca423901ddc054321788f0180e99dfc7d36ad1224a02af744f49e',
  ])
  assert.deepEqual(human.criteria.queries.slice(-2), ['urban street lifestyle portrait walking', 'people everyday life candid portrait'])
  assert.ok(human.criteria.markdown.includes('蓝天仰拍') && human.criteria.subject.includes('蓝天仰拍'))
  assert.ok(human.criteria.markdown.includes('两个成年人之间的亲吻') && human.criteria.markdown.includes('亲吻小孩'))
  assert.ok(human.criteria.negatives.includes('杂乱商业吧台'))
  assert.ok(human.criteria.color.includes('优先自然彩色') && human.criteria.color.includes('纯黑白降级处理'))
  assert.ok(human.criteria.negatives.includes('纯黑白街头摆拍') && human.criteria.negatives.includes('泳装、吊带'))
  assert.ok(human.criteria.markdown.includes('未露出膝上皮肤时直接通过') && human.criteria.markdown.includes('成年与青少年女性'))
  assert.equal(sports.criteria.name, '运动瞬间人文')
  assert.equal(sports.criteria.queries.length, 12)
  assert.equal(sports.criteria.queries[0], 'outdoor sports athlete action dynamic motion')
  assert.deepEqual(sports.samples.filter(sample => sample.grade === 'S').filter((_, index) => index % 4 === 0).map(sample => sample.name), [
    '蓝天街头腾空抓板滑手.jpg',
    '跑道旁怀抱篮球微笑的长者.jpg',
    '绿茵场凌空侧身抽射的足球少年.jpg',
    '蓝天浪花中脚踏粉板冲浪的滑手.jpg',
  ])
  assert.ok(sports.criteria.markdown.includes('R1遮盖肩部') && sports.criteria.negatives.includes('无袖球衣'))
  assert.ok(sports.criteria.markdown.includes('飞溅的雪雾、水花、沙尘') && sports.criteria.subject.includes('冰雪动态极限'))
  const bytes = await image(40, 50, '#145239')
  const bounds = { maxBytes: 100_000, timeoutMs: 1000, maxRedirects: 0, signal: f.signal }
  const calls: { url: string; request: HttpRequest }[] = []
  const client: HttpClient = { async request(url, request) {
    calls.push({ url, request })
    return { status: 200, headers: { 'content-type': 'image/png; charset=binary' }, bytes }
  } }
  const store = new BuiltinSourcingSampleStore(client)
  for (const sample of samples) {
    const meta = builtinSourcingSample(sample.imageId)!
    assert.equal(new URL(meta.sourceUrl).origin, builtinSourcingSampleOrigin)
    assert.equal(sample.thumbnailUrl, meta.sourceUrl + '?x-oss-process=image/resize,m_lfit,w_480/format,webp')
    assert.equal(sample.previewUrl, meta.sourceUrl + '?x-oss-process=image/resize,m_lfit,w_1600/format,webp')
    const result = await store.read(sample.imageId, bounds)
    assert.equal(result.mime, 'image/png')
    assert.deepEqual(result.bytes, bytes)
    assert.equal(result.digest, createHash('sha256').update(bytes).digest('hex'))
    assert.equal(result.storageRef, meta.sourceUrl)
    assert.equal(result.byteLength, bytes.length)
    assert.ok(calls.some(call => call.url === meta.distillUrl && call.request.method === 'GET'))
  }
  await assert.rejects(store.read('builtin-sample:missing', bounds), { code: 'reference-unavailable' })
  await assert.rejects(store.read(samples[0]!.imageId, { ...bounds, signal: AbortSignal.abort() }), { name: 'AbortError' })
  assert.equal(calls.length, distinctIds.size)
  for (const response of [
    { status: 404, headers: { 'content-type': 'image/png' }, bytes },
    { status: 200, headers: { 'content-type': 'text/html' }, bytes },
    { status: 200, headers: {}, bytes },
    { status: 200, headers: { 'content-type': 'image/jpeg' }, bytes: Buffer.alloc(0) },
  ]) {
    const invalid = new BuiltinSourcingSampleStore({ async request() { return response } })
    await assert.rejects(invalid.read(samples[0]!.imageId, bounds), { code: 'reference-unavailable' })
  }
  assert.equal(f.repository.manifests('sourcing:').length, 0)
})

test('curated overrides hydrate remote links, retain ratings until reset and deduplicate reuploads', async t => {
  const f = await fixture(t)
  const template = builtinSourcingSkills.find(skill => skill.id === 'warm-human-life')!
  const criteria = { ...template.criteria, name: 'My family pictures' }
  let skill = skillResponse.parse(await f.dispatch('sourcing-skill-save', { id: template.id, revision: 1, criteria })).skill
  const sample = skill.samples[0]!
  const before = structuredClone(template)
  skill = skillResponse.parse(await f.dispatch('sourcing-skill-update-sample', { id: skill.id, revision: skill.revision, imageId: sample.imageId, grade: 'A', role: 'negative' })).skill
  assert.equal(skill.samples[0]!.grade, 'A')
  assert.equal(skill.samples[0]!.role, 'negative')
  const meta = builtinSourcingSample(sample.imageId)!
  const legacy = { ...skill, samples: skill.samples.map(({ thumbnailUrl: _thumb, previewUrl: _preview, ...saved }) => saved) }
  const key = 'sourcing:skill:' + skill.id
  const manifest = f.repository.manifest(key)!
  await f.repository.commit({ aggregateId: key, expectedRevision: manifest.revision, operationId: randomUUID(), request: {}, records: [], state: toJson(legacy) })
  assert.deepEqual(skillsResponse.parse(await f.dispatch('sourcing-skills-list', {})).skills[0], skill)
  const file = await local(f.root, 'same-builtin.png', await image(40, 50, '#173b60'))
  const imported = await f.files.importFile(file.path, f.signal)
  // The importer owns content verification; this fixture supplies its verified historical digest.
  const importFile = t.mock.method(f.files, 'importFile', async () => ({ ...imported, originalBlob: { ...imported.originalBlob, digest: meta.sha256 } }))
  f.files.limits.maxPixels = 20_000_000
  f.files.limits.maxDimension = 8192
  f.files.limits.maxStorageBytes = 100_000_000
  skill = skillResponse.parse(await f.dispatch('sourcing-skill-add-samples', { id: skill.id, revision: skill.revision, role: 'positive', grade: 'S', files: [file] })).skill
  assert.equal(skill.samples.length, 49)
  importFile.mock.restore()
  const extra = await local(f.root, 'my-photo.png', await image(40, 50, '#173b60'))
  skill = skillResponse.parse(await f.dispatch('sourcing-skill-add-samples', { id: skill.id, revision: skill.revision, role: 'positive', grade: 'A', files: [extra] })).skill
  assert.equal(skill.samples.length, 50)
  assert.ok(skill.samples.some(item => item.name === 'my-photo.png' && !builtinSourcingSample(item.imageId)))
  skill = skillResponse.parse(await f.dispatch('sourcing-skill-remove-sample', { id: skill.id, revision: skill.revision, imageId: sample.imageId })).skill
  assert.equal(skill.samples.length, 49)
  assert.deepEqual(skillsResponse.parse(await f.dispatch('sourcing-skills-list', {})).skills[0], skill)
  assert.deepEqual(template, before)
  await assert.rejects(f.dispatch('sourcing-skill-delete', { id: skill.id, revision: skill.revision }), conflict)
  await assert.rejects(f.dispatch('sourcing-skill-reset', { id: skill.id, revision: 1 }), { code: 'revision-conflict' })
  const reset = skillResponse.parse(await f.dispatch('sourcing-skill-reset', { id: skill.id, revision: skill.revision })).skill
  assert.deepEqual(reset, { ...template, revision: skill.revision + 1 })
  assert.deepEqual(skillsResponse.parse(await f.dispatch('sourcing-skills-list', {})).skills[0], reset)
})

test('built-in distillation fetches remote pixels and prioritizes S samples within the sixteen image budget', async t => {
  const template = builtinSourcingSkills.find(skill => skill.id === 'warm-human-life')!
  const bytes = await image(40, 50, '#145239')
  const calls: { url: string; request: HttpRequest }[] = []
  const builtinSamples = new BuiltinSourcingSampleStore({ async request(url, request) {
    calls.push({ url, request })
    return { status: 200, headers: { 'content-type': 'image/png' }, bytes }
  } })
  const f = await fixture(t, { reply: () => template.criteria, builtinSamples })
  f.config.limits.maxReferenceImages = 16
  assert.deepEqual(await f.dispatch('sourcing-skill-distill', { id: template.id, revision: 1 }), { criteria: template.criteria })
  const call = f.vision.calls[0]!
  assert.equal(call.images.length, 16)
  assert.deepEqual(call.images.map(item => item.imageVersionId), template.samples.filter(sample => sample.grade === 'S').map(sample => sample.imageId))
  assert.equal(call.images.filter(item => template.samples.find(sample => sample.imageId === item.imageVersionId)?.grade === 'S').length, 16)
  for (const frame of call.images) {
    assert.ok(frame.bytes?.length)
    assert.equal(frame.digest, createHash('sha256').update(frame.bytes).digest('hex'))
    const meta = builtinSourcingSample(frame.imageVersionId)!
    assert.equal(frame.storedImage?.storageRef, meta.sourceUrl)
    const fetched = calls.find(item => item.url === meta.distillUrl)!
    assert.equal(fetched.request.maxBytes, f.config.limits.maxReferenceBytes)
    assert.equal(fetched.request.timeoutMs, f.config.limits.requestTimeoutMs)
    assert.equal(fetched.request.maxRedirects, f.config.limits.maxRedirects)
  }
  assert.equal(f.repository.manifests('sourcing:image:').length, 0)
})

test('built-in previews redirect to remote links through owner access and reject Session channels', async t => {
  const f = await serviceFixture()
  t.after(() => f.cleanup())
  await f.service.initialize()
  const template = builtinSourcingSkills.find(skill => skill.id === 'warm-human-life')!
  const sample = template.samples[0]!, meta = builtinSourcingSample(sample.imageId)!
  const url = `https://owner.example/api/visual-curator/resource?${new URLSearchParams({ imageVersionId: sample.imageId })}`
  for (const method of ['GET', 'HEAD']) {
    for (const thumbnail of [false, true]) {
      const response = await f.service.resource(new Request(url + (thumbnail ? '&preview=thumbnail' : ''), { method }))
      assert.equal(response.status, 302)
      assert.equal(response.headers.get('location'), thumbnail ? meta.thumbnailUrl : meta.previewUrl)
      assert.equal(response.headers.get('referrer-policy'), 'no-referrer')
      assert.equal(response.headers.get('cache-control'), 'private, no-store')
      assert.equal((await response.arrayBuffer()).byteLength, 0)
    }
  }
  const runtime = new Context(), sessionId = brandString<SessionId>('builtin-sample-session')
  t.after(() => runtime.fiber.dispose())
  await runtime.plugin(SessionStore)
  await runtime.plugin(MemorySessionDataService)
  await createLiveSession(runtime, { id: sessionId, meta: { cwd: f.root } })
  f.host.sessions.get = id => runtime.sessions.get(id)
  const { sessionToken } = z.object({ sessionToken: z.string() }).parse(await f.action('session-open', { sessionId }))
  for (const extra of ['', '&preview=thumbnail']) {
    const denied = await f.service.resource(new Request(`${url}&sessionToken=${encodeURIComponent(sessionToken)}${extra}`))
    assert.equal(denied.status, 403)
    assert.equal(z.object({ code: z.string() }).parse(await denied.json()).code, 'owner-denied')
  }
  const unknown = await f.service.resource(new Request('https://owner.example/api/visual-curator/resource?imageVersionId=builtin-sample:missing'))
  assert.equal(unknown.status, 404)
})


test('sourcing evidence and hints accept long model output without field length ceilings', () => {
  const text = '画面中可见的主体、环境与构图证据。'.repeat(500)
  const review = { ...pass, policy: { ...pass.policy, R2: { ...permitted, evidence: text } }, style: { ...permitted, evidence: text }, adaptation: { ...ready, hint: text } }
  assert.deepEqual(sourcingReviewOutputSchema.parse(review), review)
})

for (const failure of ['json', 'schema'] as const) test(`invalid ${failure} sourcing output retains diagnostics and repairs once`, async t => {
  let calls = 0
  const f = await fixture(t, { reply: () => {
    if (calls++ === 0) {
      if (failure === 'json') throw new MediaError('vision-invalid-output', 'reviewing', true, 'Invalid JSON.', 'Retry.', { modelOutput: { rawText: 'broken '.repeat(500) }, issues: ['invalid-json'] })
      return { ...pass, style: { decision: 'wrong', evidence: '证据' } }
    }
    return pass
  } })
  const file = await local(f.root, 'repair.png', await image(80, 120, '#226633')), id = randomUUID()
  await f.dispatch('sourcing-run-start', { operationId: id, skillId: documentarySkill.id, query: 'repair', mode: 'local', files: [file] })
  assert.equal((await f.settled(id)).candidates[0]?.status, 'passed')
  const [first, second] = f.vision.calls
  assert.ok(first && second)
  assert.notEqual(first.requestId, second.requestId)
  assert.equal(second.outputRepair?.requestId, first.requestId)
  const saved = z.object({ issue: z.string(), diagnostics: z.object({ issues: z.array(z.string()), rawTextPreview: z.string() }) }).parse(f.repository.manifest(`sourcing:request:${first.requestId}`)?.state)
  assert.equal(saved.issue, 'vision-invalid-output')
  assert.ok(saved.diagnostics.issues.some(issue => issue.includes(failure === 'json' ? 'invalid-json' : 'style.decision')))
  assert.ok(saved.diagnostics.rawTextPreview.length > 0 && saved.diagnostics.rawTextPreview.length <= 2000)
  const descriptor = f.vision.describeRequest(second, 'sourcing-review')
  assert.match(descriptor.instructions, /Simplified Chinese/)
  assert.match(descriptor.instructions, /role preview, original or final/)
  assert.match(descriptor.inputText, /preceding sourcing response/)
  assert.doesNotMatch(descriptor.inputText, /subjectIntegrity/)
  assert.equal(z.object({ visionCalls: z.number() }).parse(f.repository.manifest(`sourcing:run:${id}`)?.state).visionCalls, 2)
})

for (const budget of [1, 3]) test(`output repair stops at the ${budget === 1 ? 'vision' : 'repair'} budget`, async t => {
  const f = await fixture(t, { reply: () => ({}) })
  f.config.limits.maxVisionCalls = budget
  const file = await local(f.root, 'invalid.png', await image(80, 120, '#226633')), id = randomUUID()
  await f.dispatch('sourcing-run-start', { operationId: id, skillId: documentarySkill.id, query: 'budget', mode: 'local', files: [file] })
  const run = await f.settled(id)
  assert.equal(run.candidates[0]?.status, 'error')
  assert.equal(f.vision.calls.length, Math.min(budget, 2))
  assert.equal(z.object({ visionCalls: z.number() }).parse(f.repository.manifest(`sourcing:run:${id}`)?.state).visionCalls, Math.min(budget, 2))
})

test('sourcing review recovers unambiguous unclosed-policy JSON without burning an extra retry while preserving policy blocks', async t => {
  const nestedJson = '{"policy":{"R1":{"decision":"pass","evidence":"幼童豁免。"},"R2":{"decision":"pass","evidence":"幼童豁免。"},"R3":{"decision":"pass","evidence":"幼童豁免。"},"R4":{"decision":"pass","evidence":"幼童豁免。"},"R5":{"decision":"pass","evidence":"非同性伴侣题材。"},"style":{"decision":"pass","evidence":"温暖自然人像。"},"adaptation":{"potential":"crop-outpaint","hint":"上方留白放时钟。"}}'
  const recovered = sourcingReviewOutputSchema.parse(recoverSourcingReviewOutput(nestedJson))
  assert.equal(recovered.style.decision, 'pass')
  assert.equal(recovered.adaptation.potential, 'crop-outpaint')
  // Full workflow: recovers on attempt 0 with a single vision call.
  const f = await fixture(t, { reply: () => {
    throw new MediaError('vision-invalid-output', 'reviewing', true, 'The vision response is not valid JSON.', 'Retry.', { modelOutput: { rawText: nestedJson }, issues: ['invalid-json'] })
  } })
  const file = await local(f.root, 'nested.png', await image(80, 120, '#226633')), id = randomUUID()
  await f.dispatch('sourcing-run-start', { operationId: id, skillId: documentarySkill.id, query: 'nested', mode: 'local', files: [file] })
  assert.equal((await f.settled(id)).candidates[0]?.status, 'passed')
  assert.equal(f.vision.calls.length, 1)
  // Policy violations nested inside unclosed policy still block strictly after recovery.
  const nestedFail = nestedJson.replace('"R1":{"decision":"pass"', '"R1":{"decision":"fail"')
  assert.equal(sourcingStatus(sourcingReviewOutputSchema.parse(recoverSourcingReviewOutput(nestedFail))), 'blocked')
})

test('preview review loads graded thumbnail anchors once and keeps candidate attire separate', async t => {
  const template = builtinSourcingSkills.find(skill => skill.id === 'warm-human-life')!
  const bytes = await image(60, 90, '#193e66'), requests: string[] = []
  const builtinSamples = new BuiltinSourcingSampleStore({ async request(url) {
    requests.push(url)
    return { status: 200, bytes, headers: { 'content-type': 'image/png' } }
  } })
  const session = isolatedSession(), items = [galleryPhoto('one'), galleryPhoto('two')]
  t.mock.method(session.api, 'photos', async () => ({ items, nextCursor: null }))
  t.mock.method(session.media, 'request', async () => ({ status: 200, bytes, headers: { 'content-type': 'image/png' } }))
  const f = await fixture(t, { unsplash: session, builtinSamples })
  f.config.limits.sourcingReviewReferenceSamples = 3
  const negative = template.samples.find(sample => sample.grade === 'A')!
  await f.dispatch('sourcing-skill-update-sample', { id: template.id, revision: 1, imageId: negative.imageId, role: 'negative' })
  const id = randomUUID()
  await f.dispatch('sourcing-run-start', { operationId: id, skillId: template.id, query: 'family activity', mode: 'unsplash-api', searchMode: 'keyword' })
  assert.deepEqual((await f.settled(id)).candidates.map(candidate => candidate.status), ['passed', 'passed'])
  assert.equal(requests.length, 3)
  const positiveIds = template.samples.filter(sample => sample.grade === 'S').slice(0, 2).map(sample => sample.imageId)
  for (const call of f.vision.calls) {
    assert.deepEqual(call.images.map(image => image.role), ['preview', 'skill-positive', 'skill-positive', 'skill-negative'])
    assert.deepEqual(call.images.slice(1).map(image => image.imageVersionId), [...positiveIds, negative.imageId])
    assert.equal(call.reasoningEffort, 'low')
  }
  assert.deepEqual(requests, [...positiveIds, negative.imageId].map(id => builtinSourcingSample(id)!.thumbnailUrl))
  assert.equal(f.repository.manifests('sourcing:image:').length, 2)
  assert.deepEqual(z.object({ skipped: z.array(z.json()) }).parse(f.repository.manifest(`sourcing:references:${id}`)?.state).skipped, [])
})

test('unavailable style samples are recorded without preventing candidate review', async t => {
  const builtinSamples = new BuiltinSourcingSampleStore({ async request() { throw new MediaError('remote-request-failed', 'reference', true, 'Unavailable.', 'Retry.') } })
  const f = await fixture(t, { builtinSamples })
  const file = await local(f.root, 'candidate.png', await image(80, 120, '#226633')), id = randomUUID()
  await f.dispatch('sourcing-run-start', { operationId: id, skillId: 'warm-human-life', query: 'references', mode: 'local', files: [file] })
  assert.equal((await f.settled(id)).candidates[0]?.status, 'passed')
  assert.equal(f.vision.calls[0]?.images.length, 1)
  assert.equal(f.vision.calls[0]?.reasoningEffort, undefined)
  const saved = z.object({ loaded: z.array(z.string()), skipped: z.array(z.object({ issue: z.string() })) }).parse(f.repository.manifest(`sourcing:references:${id}`)?.state)
  assert.deepEqual(saved.loaded, [])
  assert.equal(saved.skipped.length, 4)
  assert.ok(saved.skipped.every(entry => entry.issue === 'remote-request-failed'))
})

test('three preview workers overlap while preserving order and serialized run budgets', { timeout: 10000 }, async t => {
  const entered = Promise.withResolvers<void>(), release = Promise.withResolvers<void>()
  t.after(() => release.resolve())
  let active = 0, peak = 0, enteredCount = 0
  const session = isolatedSession(), items = Array.from({ length: 5 }, (_, index) => galleryPhoto(`parallel-${index}`))
  const bytes = await image(60, 90, '#193e66')
  t.mock.method(session.api, 'photos', async () => ({ items, nextCursor: null }))
  t.mock.method(session.media, 'request', async () => ({ status: 200, bytes, headers: { 'content-type': 'image/png' } }))
  const f = await fixture(t, { unsplash: session, reply: async () => {
    active++; peak = Math.max(peak, active)
    if (++enteredCount === 3) entered.resolve()
    try { await release.promise; return pass } finally { active-- }
  } })
  f.config.limits.sourcingPreviewConcurrency = 3
  f.config.limits.maxReferenceBytes = 10000
  f.config.limits.maxDownloadBytes = 50000
  const id = randomUUID()
  await f.dispatch('sourcing-run-start', { operationId: id, skillId: documentarySkill.id, query: 'parallel', mode: 'unsplash-api' })
  await entered.promise
  assert.equal(active, 3)
  assert.equal(f.vision.calls.length, 3)
  release.resolve()
  const run = await f.settled(id)
  assert.equal(peak, 3)
  assert.equal(active, 0)
  assert.deepEqual(run.candidates.map(candidate => candidate.photoUrl), items.map(item => item.pageUrl))
  assert.ok(run.candidates.every(candidate => candidate.status === 'passed'))
  const saved = z.object({ visionCalls: z.number(), reservedBytes: z.number() }).parse(f.repository.manifest(`sourcing:run:${id}`)?.state)
  assert.equal(saved.visionCalls, 5)
  assert.equal(saved.reservedBytes, bytes.length * 5)
})

test('parallel Skills share the profile preview limit and reject a third run at the configured cap', { timeout: 10000 }, async t => {
  const entered = Promise.withResolvers<void>(), release = Promise.withResolvers<void>()
  t.after(() => release.resolve())
  const session = isolatedSession(), bytes = await image(60, 90, '#314c67')
  t.mock.method(session.api, 'photos', async (scope: GalleryPhotoScope) => {
    assert.equal(scope.kind, 'search')
    if (scope.kind !== 'search') assert.fail('Expected keyword search')
    return { items: Array.from({ length: 4 }, (_, index) => galleryPhoto(`${scope.query}-${index}`)), nextCursor: null }
  })
  t.mock.method(session.media, 'request', async () => ({ status: 200, bytes, headers: { 'content-type': 'image/png' } }))
  let active = 0, peak = 0, calls = 0
  const criteriaNames = new Set<string>()
  const f = await fixture(t, { unsplash: session, reply: async input => {
    criteriaNames.add(z.object({ criteria: z.object({ name: z.string() }) }).parse(input.usage).criteria.name)
    active++; peak = Math.max(peak, active)
    if (++calls === 3) entered.resolve()
    try { await release.promise; return pass } finally { active-- }
  } })
  assert.equal(f.config.limits.sourcingMaxConcurrentRuns, 3)
  assert.equal(f.config.limits.sourcingGlobalPreviewConcurrency, 6)
  for (const limits of [{ sourcingMaxConcurrentRuns: 9 }, { sourcingGlobalPreviewConcurrency: 17 }]) assert.throws(() => resolveConfig({ limits }), z.ZodError)
  f.config.limits.sourcingMaxConcurrentRuns = 2
  f.config.limits.sourcingPreviewConcurrency = 2
  f.config.limits.sourcingGlobalPreviewConcurrency = 3
  const other = skillResponse.parse(await f.dispatch('sourcing-skill-save', { criteria: { ...documentarySkill.criteria, name: 'Other Skill' } })).skill
  const first = randomUUID(), second = randomUUID()
  for (const [id, skillId, query] of [[first, documentarySkill.id, 'first'], [second, other.id, 'second']]) {
    await f.dispatch('sourcing-run-start', { operationId: id!, skillId: skillId!, query: query!, mode: 'unsplash-api', searchMode: 'keyword' })
  }
  await entered.promise
  assert.equal(active, 3)
  assert.deepEqual(criteriaNames, new Set([documentarySkill.criteria.name, other.criteria.name]))
  assert.equal(f.tasks.busy, true)
  const third = randomUUID()
  await assert.rejects(f.dispatch('sourcing-run-start', { operationId: third, skillId: documentarySkill.id, query: 'third', mode: 'unsplash-api' }), { name: 'CuratorError', code: 'SOURCING_RUN_LIMIT', stage: 'sourcing' })
  assert.equal(f.repository.manifest(`sourcing:run:${third}`), undefined)
  release.resolve()
  const runs = await Promise.all([f.settled(first), f.settled(second)])
  assert.equal(peak, 3)
  assert.equal(active, 0)
  assert.ok(runs.every(run => run.status === 'complete' && run.candidates.length === 4 && run.candidates.every(candidate => candidate.status === 'passed')))
  assert.equal(calls, 8)
})

test('more and related continuations share run admission without blocking unrelated runs', { timeout: 10000 }, async t => {
  const entered = Promise.withResolvers<void>(), release = Promise.withResolvers<void>()
  t.after(() => release.resolve())
  const session = isolatedSession(), bytes = await image(60, 90, '#314c68')
  t.mock.method(session.api, 'photos', async (scope: GalleryPhotoScope, cursor: string | null) => {
    if (scope.kind === 'related') return { items: [galleryPhoto(`related-${scope.photoId}`)], nextCursor: null }
    assert.equal(scope.kind, 'search')
    if (scope.kind !== 'search') assert.fail('Expected keyword search')
    return { items: [galleryPhoto(`${scope.query}-${cursor ?? 'first'}`)], nextCursor: cursor === null ? 'next' : null }
  })
  t.mock.method(session.media, 'request', async () => ({ status: 200, bytes, headers: { 'content-type': 'image/png' } }))
  let continuing = false, reviewers = 0
  const f = await fixture(t, { unsplash: session, reply: async () => {
    if (continuing) { if (++reviewers === 2) entered.resolve(); await release.promise }
    return pass
  } })
  f.config.limits.sourcingPreviewConcurrency = 1
  f.config.limits.sourcingGlobalPreviewConcurrency = 2
  f.config.limits.sourcingMaxConcurrentRuns = 2
  const ids = [randomUUID(), randomUUID(), randomUUID()]
  const completed: SourcingRun[] = []
  for (const [index, id] of ids.entries()) {
    await f.dispatch('sourcing-run-start', { operationId: id, skillId: documentarySkill.id, query: `continuation-${index}`, mode: 'unsplash-api', searchMode: 'keyword' })
    completed.push(await f.settled(id))
  }
  const [first, second, third] = completed
  assert.ok(first && second && third)
  continuing = true
  await f.dispatch('sourcing-run-more', { id: first.id })
  await f.dispatch('sourcing-run-related', { id: second.id, candidateId: second.candidates[0]!.id })
  await entered.promise
  await assert.rejects(f.dispatch('sourcing-run-more', { id: third.id }), { name: 'CuratorError', code: 'SOURCING_RUN_LIMIT', stage: 'sourcing' })
  await assert.rejects(f.dispatch('sourcing-related-start', { id: third.id, operationId: randomUUID(), candidateId: third.candidates[0]!.id }), { name: 'CuratorError', code: 'SOURCING_RUN_LIMIT', stage: 'sourcing' })
  await assert.rejects(f.dispatch('sourcing-run-more', { id: first.id }), conflict)
  await assert.rejects(f.dispatch('sourcing-run-related', { id: second.id, candidateId: second.candidates[0]!.id }), conflict)
  release.resolve()
  assert.equal((await f.settled(first.id)).candidates.length, 2)
  assert.equal((await f.settled(second.id)).candidates.length, 2)
  assert.equal((await f.settled(third.id)).candidates.length, 1)
})

test('stopping a queued run removes its preview waiter without stopping another Skill', { timeout: 10000 }, async t => {
  const entered = Promise.withResolvers<void>(), release = Promise.withResolvers<void>()
  t.after(() => release.resolve())
  const session = isolatedSession(), bytes = await image(60, 90, '#315b67')
  t.mock.method(session.api, 'photos', async () => ({ items: [galleryPhoto()], nextCursor: null }))
  const media = t.mock.method(session.media, 'request', async () => ({ status: 200, bytes, headers: { 'content-type': 'image/png' } }))
  const f = await fixture(t, { unsplash: session, reply: async () => { entered.resolve(); await release.promise; return pass } })
  f.config.limits.sourcingPreviewConcurrency = 1
  f.config.limits.sourcingGlobalPreviewConcurrency = 1
  const other = skillResponse.parse(await f.dispatch('sourcing-skill-save', { criteria: { ...documentarySkill.criteria, name: 'Queued Skill' } })).skill
  const first = randomUUID(), second = randomUUID()
  await f.dispatch('sourcing-run-start', { operationId: first, skillId: documentarySkill.id, query: 'holding permit', mode: 'unsplash-api' })
  await entered.promise
  await f.dispatch('sourcing-run-start', { operationId: second, skillId: other.id, query: 'queued permit', mode: 'unsplash-api' })
  const stopped = runResponse.parse(await f.dispatch('sourcing-run-stop', { id: second })).run
  assert.equal(stopped.status, 'stopped')
  assert.ok(stopped.candidates.every(candidate => candidate.status === 'error' && candidate.issue === 'cancelled'))
  assert.equal(runResponse.parse(await f.dispatch('sourcing-run-read', { id: first })).run.status, 'running')
  assert.equal(f.tasks.busy, true)
  assert.equal(media.mock.callCount(), 1)
  release.resolve()
  assert.equal((await f.settled(first)).status, 'complete')
  const third = randomUUID()
  await f.dispatch('sourcing-run-start', { operationId: third, skillId: other.id, query: 'reused permit', mode: 'unsplash-api' })
  assert.equal((await f.settled(third)).status, 'complete')
  assert.equal(media.mock.callCount(), 2)
  assert.equal(f.vision.calls.length, 2)
})

test('disposal aborts queued runs and drains every in-flight reviewer before storage can close', { timeout: 10000 }, async t => {
  const entered = Promise.withResolvers<void>(), release = Promise.withResolvers<void>()
  t.after(() => release.resolve())
  const f = await fixture(t, { reply: async () => { entered.resolve(); await release.promise; return pass } })
  f.config.limits.sourcingPreviewConcurrency = 1
  f.config.limits.sourcingGlobalPreviewConcurrency = 1
  const source = await local(f.root, 'dispose.png', await image(80, 120, '#215c67'))
  const first = randomUUID(), second = randomUUID()
  for (const id of [first, second]) await f.dispatch('sourcing-run-start', { operationId: id, skillId: documentarySkill.id, query: 'dispose', mode: 'local', files: [source] })
  await entered.promise
  let disposed = false
  const disposal = f.tasks.dispose().then(() => { disposed = true })
  await setImmediate()
  assert.equal(disposed, false)
  release.resolve()
  await disposal
  assert.equal(f.tasks.busy, false)
  assert.equal(f.vision.calls.length, 1)
  for (const id of [first, second]) {
    const saved = z.object({ status: z.literal('stopped'), candidates: z.array(z.object({ status: z.literal('error'), issue: z.literal('cancelled') })) }).parse(f.repository.manifest(`sourcing:run:${id}`)?.state)
    assert.equal(saved.candidates.length, 1)
  }
  await assert.rejects(f.dispatch('sourcing-runs-list', {}), { name: 'AbortError' })
})

test('the twenty-run list retains an older active run alongside the newest settled runs', { timeout: 10000 }, async t => {
  const entered = Promise.withResolvers<void>(), release = Promise.withResolvers<void>()
  t.after(() => release.resolve())
  const f = await fixture(t, { reply: async () => { entered.resolve(); await release.promise; return pass } })
  const source = await local(f.root, 'retained.png', await image(80, 120, '#415c67'))
  const id = randomUUID()
  await f.dispatch('sourcing-run-start', { operationId: id, skillId: documentarySkill.id, query: 'retained active run', mode: 'local', files: [source] })
  await entered.promise
  const base = z.record(z.string(), z.json()).parse(f.repository.manifest(`sourcing:run:${id}`)?.state)
  const settledIds: string[] = []
  for (let index = 1; index <= 21; index++) {
    const settledId = randomUUID()
    settledIds.push(settledId)
    await f.repository.commit({ aggregateId: `sourcing:run:${settledId}`, expectedRevision: 0, operationId: randomUUID(), request: {}, records: [], state: { ...base, id: settledId, status: 'complete', createdAt: `2099-01-${String(index).padStart(2, '0')}T00:00:00.000Z`, candidates: [] } })
  }
  const { runs } = z.object({ runs: z.array(sourcingRunSchema) }).parse(await f.dispatch('sourcing-runs-list', {}))
  assert.equal(runs.length, 20)
  assert.deepEqual(runs.map(run => run.id), [...settledIds.slice(-19).reverse(), id])
  release.resolve()
  await f.settled(id)
})

test('stop waits for every in-flight reviewer and prevents late candidate completion', { timeout: 10000 }, async t => {
  const entered = Promise.withResolvers<void>(), release = Promise.withResolvers<void>()
  t.after(() => release.resolve())
  let calls = 0, finished = 0
  const f = await fixture(t, { reply: async () => {
    if (++calls === 2) entered.resolve()
    await release.promise
    finished++
    return pass
  } })
  f.config.limits.sourcingPreviewConcurrency = 2
  const files = await Promise.all([0, 1, 2].map(async index => await local(f.root, `cancel-${index}.png`, await image(80 + index, 120, '#226633'))))
  const id = randomUUID()
  await f.dispatch('sourcing-run-start', { operationId: id, skillId: documentarySkill.id, query: 'cancel', mode: 'local', files })
  await entered.promise
  let settled = false
  const stop = f.dispatch('sourcing-run-stop', { id }).then(result => { settled = true; return result })
  await setImmediate()
  assert.equal(settled, false)
  release.resolve()
  const run = runResponse.parse(await stop).run
  assert.equal(run.status, 'stopped')
  assert.equal(finished, 2)
  assert.equal(calls, 2)
  assert.ok(run.candidates.every(candidate => candidate.status === 'error'))
  assert.deepEqual((await f.dispatch('sourcing-run-read', { id })), { run })
})

for (const orientation of ['any', 'landscape', 'squarish'] as const) test(`online sourcing honors ${orientation} orientation`, async t => {
  const session = isolatedSession()
  t.mock.method(session.api, 'photos', async (scope: GalleryPhotoScope) => {
    assert.deepEqual(scope, { kind: 'search', query: 'orientation', plus: 'none', ...(orientation === 'any' ? {} : { orientation }) })
    return { items: [], nextCursor: null }
  })
  const f = await fixture(t, { unsplash: session }), id = randomUUID()
  await f.dispatch('sourcing-run-start', { operationId: id, skillId: documentarySkill.id, query: 'orientation', mode: 'unsplash-api', orientation })
  assert.equal((await f.settled(id)).status, 'complete')
})


test('preview effort resolves exact supported levels without changing original defaults', async t => {
  const config = resolveConfig({ vision: { backend: 'native', provider: 'fixture', model: 'registered', reasoningEffort: 'high' } })
  let info: LlmResolvedModelInfo = { provider: 'fixture', id: 'registered', name: 'Registered', reasoning: { efforts: ['medium', 'high'].map(id => ({ id: brandString<ReasoningEffortId>(id), name: id })) } }
  const provider = new NativeVisionProvider(config, {
    llm: { async prepareCall() { assert.fail('Effort resolution must not send a model request') }, async resolveModelInfo(route, model) { assert.equal(route, 'fixture'); assert.equal(model, 'registered'); return info } },
    attachments: { async saveImages() { assert.fail('No attachment writes during lookup') }, async readImage() { assert.fail('No attachment reads during lookup') } },
    media: { async request() { assert.fail('No transport during lookup') } },
  })
  assert.equal(await provider.resolveReasoningEffort('low', t.signal), 'medium')
  assert.equal(await provider.resolveReasoningEffort('high', t.signal), 'high')
  info = { provider: 'fixture', id: 'registered', name: 'Registered' }
  assert.equal(await provider.resolveReasoningEffort('low', t.signal), undefined)
  assert.equal(provider.config.reasoningEffort, 'high')
})

test('historical cursors retain their original scope when orientation was never saved', async t => {
  const session = isolatedSession(), scopes: GalleryPhotoScope[] = []
  t.mock.method(session.api, 'photos', async (scope: GalleryPhotoScope) => { scopes.push(scope); return { items: [], nextCursor: 'old-cursor' } })
  const f = await fixture(t, { unsplash: session }), id = randomUUID()
  await f.dispatch('sourcing-run-start', { operationId: id, skillId: documentarySkill.id, query: 'historical', mode: 'unsplash-api' })
  await f.settled(id)
  const key = `sourcing:run:${id}`, manifest = f.repository.manifest(key)!
  const { orientation: _orientation, searchState: _searchState, ...state } = z.record(z.string(), z.json()).parse(manifest.state)
  await f.repository.commit({ aggregateId: key, expectedRevision: manifest.revision, operationId: randomUUID(), request: {}, records: [], state })
  await f.dispatch('sourcing-run-more', { id })
  assert.equal((await f.settled(id)).status, 'complete')
  assert.deepEqual(scopes.map(scope => scope.kind === 'search' ? scope.orientation : undefined), ['portrait', undefined])
})


async function hybridFixture(t: TestContext, hasAccount = false, reply?: VisionReply) {
  const session = isolatedSession(hasAccount), bytes = await image(60, 90, '#185366')
  t.mock.method(session.media, 'request', async () => ({ status: 200, bytes, headers: { 'content-type': 'image/png' } }))
  const builtinSamples = new BuiltinSourcingSampleStore({ async request() {
    return { status: 200, bytes, headers: { 'content-type': 'image/png' } }
  } })
  const f = await fixture(t, { unsplash: session, builtinSamples, ...(reply ? { reply } : {}) })
  f.config.limits.sourcingReviewReferenceSamples = 0
  f.config.limits.sourcingHybridVisualRatio = 0.5
  return { ...f, session, bytes }
}

function candidatePhotoIds(run: SourcingRun) { return run.candidates.map(candidate => candidate.photoUrl?.split('/').at(-1)) }

function savedRetrieval(f: SourcingFixture, id: string) {
  return z.object({ nextPage: z.number(), searchState: z.json().optional(), relatedCursors: z.record(z.string(), z.string().nullable()).optional() })
    .parse(f.repository.manifest(`sourcing:run:${id}`)?.state)
}

test('a passed target advances online pages until enough candidates pass and manual more fetches one further page', async t => {
  let reviews = 0
  const f = await hybridFixture(t, false, () => ++reviews === 1 ? blocked : pass), id = randomUUID()
  f.config.limits.pageSize = 2
  f.config.limits.sourcingPreviewConcurrency = 1
  let pages = 0
  t.mock.method(f.session.api, 'photos', async (scope: GalleryPhotoScope, cursor: string | null) => {
    assert.equal(scope.kind, 'search')
    assert.equal(cursor, pages === 0 ? null : `target-${pages}`)
    pages++
    return { items: [galleryPhoto(`page-${pages}-1`), galleryPhoto(`page-${pages}-2`)], nextCursor: `target-${pages}` }
  })
  await f.dispatch('sourcing-run-start', { operationId: id, skillId: documentarySkill.id, query: 'target', mode: 'unsplash-api', searchMode: 'keyword', targetPassedCount: 3 })
  const first = await f.settled(id)
  assert.equal(first.status, 'complete')
  assert.equal(first.targetPassedCount, 3)
  assert.equal(first.candidates.filter(candidate => candidate.status === 'passed').length, 3)
  assert.equal(first.candidates[0]?.status, 'blocked')
  assert.equal(pages, 2)
  assert.equal(first.hasMore, true)
  await f.dispatch('sourcing-run-more', { id })
  const more = await f.settled(id)
  assert.equal(more.status, 'complete')
  assert.equal(more.candidates.length, 6)
  assert.equal(more.candidates.filter(candidate => candidate.status === 'passed').length, 5)
  assert.equal(pages, 3)
})

test('omitting a passed target retains one-page online sourcing and rejects invalid targets before searching', async t => {
  const f = await hybridFixture(t), id = randomUUID()
  const listing = t.mock.method(f.session.api, 'photos', async () => ({ items: [galleryPhoto('untargeted')], nextCursor: 'next' }))
  const request = { skillId: documentarySkill.id, query: 'one page', mode: 'unsplash-api', searchMode: 'keyword' }
  for (const targetPassedCount of [0, 51, 1.5, '3']) await assert.rejects(f.dispatch('sourcing-run-start', { ...request, operationId: randomUUID(), targetPassedCount }), z.ZodError)
  assert.equal(listing.mock.callCount(), 0)
  await f.dispatch('sourcing-run-start', { ...request, operationId: id })
  const run = await f.settled(id)
  assert.equal(run.status, 'complete')
  assert.equal(run.targetPassedCount, undefined)
  assert.equal(run.candidates.length, 1)
  assert.equal(run.hasMore, true)
  assert.equal(listing.mock.callCount(), 1)
})

test('reaching a passed target drains in-flight reviewers and removes untouched candidates without fake errors', { timeout: 10000 }, async t => {
  const entered = Promise.withResolvers<void>(), firstRelease = Promise.withResolvers<void>(), drainRelease = Promise.withResolvers<void>()
  t.after(() => { firstRelease.resolve(); drainRelease.resolve() })
  let reviews = 0, finished = 0
  const f = await hybridFixture(t, false, async () => {
    const index = ++reviews
    if (index === 3) entered.resolve()
    await (index === 1 ? firstRelease.promise : drainRelease.promise)
    finished++
    return pass
  }), id = randomUUID()
  f.config.limits.pageSize = 5
  f.config.limits.sourcingPreviewConcurrency = 3
  const listing = t.mock.method(f.session.api, 'photos', async () => ({ items: Array.from({ length: 5 }, (_, index) => galleryPhoto(`target-worker-${index}`)), nextCursor: 'more' }))
  await f.dispatch('sourcing-run-start', { operationId: id, skillId: documentarySkill.id, query: 'target workers', mode: 'unsplash-api', searchMode: 'keyword', targetPassedCount: 1 })
  await entered.promise
  assert.equal(reviews, 3)
  firstRelease.resolve()
  const deadline = performance.now() + 5000
  let running: SourcingRun
  do {
    running = runResponse.parse(await f.dispatch('sourcing-run-read', { id })).run
    if (running.candidates.some(candidate => candidate.status === 'passed')) break
    assert.ok(performance.now() < deadline, 'The first reviewer did not save its result')
    await setImmediate()
  } while (true)
  assert.equal(running.status, 'running')
  assert.equal(finished, 1)
  assert.equal(reviews, 3)
  drainRelease.resolve()
  const run = await f.settled(id)
  assert.equal(run.status, 'complete')
  assert.equal(finished, 3)
  assert.equal(reviews, 3)
  assert.deepEqual(candidatePhotoIds(run), ['target-worker-0', 'target-worker-1', 'target-worker-2'])
  assert.ok(run.candidates.every(candidate => candidate.status === 'passed' && candidate.issue === undefined))
  assert.equal(listing.mock.callCount(), 1)
})

for (const limit of ['pages', 'candidates', 'vision', 'downloads', 'supply', 'empty'] as const) test(`a passed target respects ${limit} limits before reaching the requested total`, async t => {
  const f = await hybridFixture(t, false, () => blocked), id = randomUUID()
  f.config.limits.pageSize = 2
  f.config.limits.sourcingPreviewConcurrency = 1
  if (limit === 'pages') f.config.limits.maxSearchPages = 2
  if (limit === 'candidates') f.config.limits.maxCandidates = 3
  if (limit === 'vision') f.config.limits.maxVisionCalls = 3
  if (limit === 'downloads') { f.config.limits.maxReferenceBytes = f.bytes.length; f.config.limits.maxDownloadBytes = f.bytes.length * 2 }
  let pages = 0
  t.mock.method(f.session.api, 'photos', async () => {
    pages++
    return { items: limit === 'empty' ? [] : [galleryPhoto(`limit-${pages}-1`), galleryPhoto(`limit-${pages}-2`)], nextCursor: limit === 'supply' ? null : `limit-${pages}` }
  })
  await f.dispatch('sourcing-run-start', { operationId: id, skillId: documentarySkill.id, query: 'bounded target', mode: 'unsplash-api', searchMode: 'keyword', targetPassedCount: 50 })
  const run = await f.settled(id)
  assert.equal(run.status, 'complete')
  assert.equal(run.candidates.filter(candidate => candidate.status === 'passed').length, 0)
  assert.equal(pages, ['pages', 'candidates', 'vision'].includes(limit) ? 2 : 1)
  assert.equal(run.candidates.length, limit === 'pages' ? 4 : limit === 'candidates' || limit === 'vision' ? 3 : limit === 'empty' ? 0 : 2)
  assert.equal(run.hasMore, limit === 'empty')
  assert.ok(run.candidates.every(candidate => candidate.status === 'blocked'))
})

for (const legacy of [false, true]) test(`${legacy ? 'legacy' : 'keyword'} retrieval defers an author already represented twice without rejecting their next photo`, async t => {
  const f = await hybridFixture(t), id = randomUUID()
  f.config.limits.pageSize = 2
  const listing = t.mock.method(f.session.api, 'photos', async (_scope: GalleryPhotoScope, cursor: string | null) => ({
    items: cursor === null ? ['first', 'second'].map(id => galleryPhoto(id)) : [
      { ...galleryPhoto('repeat'), promoted: true, likes: 300 },
      { ...galleryPhoto('new-author'), photographer: 'New photographer', promoted: false, likes: 0 },
    ], nextCursor: cursor === null ? 'author-next' : null,
  }))
  await f.dispatch('sourcing-run-start', { operationId: id, skillId: documentarySkill.id, query: 'author diversity', mode: 'unsplash-api', searchMode: 'keyword' })
  assert.deepEqual(candidatePhotoIds(await f.settled(id)), ['first', 'second'])
  if (legacy) {
    const aggregateId = `sourcing:run:${id}`, manifest = f.repository.manifest(aggregateId)!
    const { searchState: _searchState, ...state } = z.record(z.string(), z.json()).parse(manifest.state)
    await f.repository.commit({ aggregateId, expectedRevision: manifest.revision, operationId: randomUUID(), request: {}, records: [], state })
  }
  await f.dispatch('sourcing-run-more', { id })
  const run = await f.settled(id)
  assert.deepEqual(candidatePhotoIds(run), ['first', 'second', 'new-author', 'repeat'])
  assert.ok(run.candidates.every(candidate => candidate.status === 'passed'))
  assert.equal(listing.mock.callCount(), 2)
})

test('visual continuation retains quality metadata and ranks buffered authors against the saved run', async t => {
  const f = await hybridFixture(t), id = randomUUID()
  f.config.limits.pageSize = 2
  f.config.limits.sourcingVisualSeedLimit = 1
  t.mock.method(f.session.api, 'createVisualSearch', async () => 'quality-buffer')
  const listing = t.mock.method(f.session.api, 'photos', async () => ({ items: [
    ...['first', 'second', 'repeat'].map(id => ({ ...galleryPhoto(id), promoted: true, likes: 200 })),
    { ...galleryPhoto('new-author'), photographer: 'New photographer', promoted: false, likes: 50 },
  ], nextCursor: null }))
  await f.dispatch('sourcing-run-start', { operationId: id, skillId: 'warm-human-life', query: 'buffered diversity', mode: 'unsplash-api', searchMode: 'visual' })
  assert.deepEqual(candidatePhotoIds(await f.settled(id)), ['first', 'second'])
  const saved = z.object({ visualSessions: z.array(z.object({ buffer: z.array(z.object({ id: z.string(), promoted: z.boolean(), likes: z.number() })) })) }).parse(savedRetrieval(f, id).searchState)
  assert.deepEqual(saved.visualSessions[0]?.buffer, [
    { id: 'new-author', promoted: false, likes: 50 }, { id: 'repeat', promoted: true, likes: 200 },
  ])
  await f.dispatch('sourcing-run-more', { id })
  const run = await f.settled(id)
  assert.deepEqual(candidatePhotoIds(run), ['first', 'second', 'new-author', 'repeat'])
  assert.ok(run.candidates.every(candidate => candidate.status === 'passed'))
  assert.equal(listing.mock.callCount(), 1)
  assert.equal(run.hasMore, false)
})

test('a visual-majority hybrid ratio preserves four visual and two keyword slots in a six-photo batch', async t => {
  const f = await hybridFixture(t), id = randomUUID()
  f.config.limits.pageSize = 6
  f.config.limits.sourcingHybridVisualRatio = 0.65
  f.config.limits.sourcingVisualSeedLimit = 1
  t.mock.method(f.session.api, 'createVisualSearch', async () => 'visual-majority')
  t.mock.method(f.session.api, 'photos', async (scope: GalleryPhotoScope, _cursor: string | null, pageSize: number) => {
    if (scope.kind === 'search') {
      assert.equal(pageSize, 6)
      return { items: ['keyword-one', 'keyword-two'].map(id => ({ ...galleryPhoto(id), promoted: true, likes: 300 })), nextCursor: null }
    }
    assert.deepEqual(scope, { kind: 'visual', visualSearchId: 'visual-majority' })
    return { items: ['visual-one', 'visual-two', 'visual-three', 'visual-four'].map(id => galleryPhoto(id)), nextCursor: null }
  })
  await f.dispatch('sourcing-run-start', { operationId: id, skillId: 'warm-human-life', query: 'visual majority', mode: 'unsplash-api' })
  const run = await f.settled(id)
  assert.deepEqual(candidatePhotoIds(run), ['visual-one', 'keyword-one', 'visual-two', 'keyword-two', 'visual-three', 'visual-four'])
  assert.deepEqual(run.candidates.map(candidate => candidate.retrievalSource), ['visual', 'keyword', 'visual', 'keyword', 'visual', 'visual'])
})

test('hybrid keyword duplicate refill stops at its quota and surplus keywords preserve visual slots', async t => {
  const f = await hybridFixture(t), id = randomUUID()
  f.config.limits.pageSize = 6
  f.config.limits.sourcingHybridVisualRatio = 0.65
  f.config.limits.sourcingVisualSeedLimit = 1
  const keywordCursors: (string | null)[] = []
  t.mock.method(f.session.api, 'createVisualSearch', async () => 'visual-refill')
  t.mock.method(f.session.api, 'photos', async (scope: GalleryPhotoScope, cursor: string | null, pageSize: number) => {
    if (scope.kind === 'search') {
      assert.equal(pageSize, 6)
      keywordCursors.push(cursor)
      assert.ok(keywordCursors.length <= 2, 'Keyword refill must stop once its two slots are filled')
      return cursor === null
        ? { items: ['keyword-one', 'keyword-one'].map(id => galleryPhoto(id)), nextCursor: 'refill-page' }
        : { items: ['keyword-one', 'keyword-two', 'keyword-three', 'keyword-four'].map(id => galleryPhoto(id)), nextCursor: 'unused-page' }
    }
    assert.deepEqual(scope, { kind: 'visual', visualSearchId: 'visual-refill' })
    return { items: ['visual-one', 'visual-two', 'visual-three', 'visual-four'].map(id => galleryPhoto(id)), nextCursor: null }
  })
  await f.dispatch('sourcing-run-start', { operationId: id, skillId: 'warm-human-life', query: 'duplicate refill', mode: 'unsplash-api' })
  const run = await f.settled(id)
  assert.equal(run.status, 'complete')
  assert.deepEqual(keywordCursors, [null, 'refill-page'])
  assert.deepEqual(candidatePhotoIds(run), ['visual-one', 'keyword-one', 'visual-two', 'keyword-two', 'visual-three', 'visual-four'])
  assert.deepEqual(run.candidates.map(candidate => candidate.retrievalSource), ['visual', 'keyword', 'visual', 'keyword', 'visual', 'visual'])
})

test('hybrid retrieval prioritizes overlap and interleaves visual and keyword candidates', async t => {
  const f = await hybridFixture(t), id = randomUUID()
  f.config.limits.pageSize = 6
  f.config.limits.sourcingVisualSeedLimit = 1
  t.mock.method(f.session.api, 'createVisualSearch', async () => 'hybrid-session')
  t.mock.method(f.session.api, 'photos', async (scope: GalleryPhotoScope, _cursor: string | null, pageSize: number) => {
    if (scope.kind === 'search') { assert.equal(pageSize, 9); return { items: ['both', 'keyword-1', 'keyword-2'].map(id => galleryPhoto(id)), nextCursor: null } }
    assert.deepEqual(scope, { kind: 'visual', visualSearchId: 'hybrid-session' })
    assert.equal(pageSize, 30)
    return { items: ['visual-1', 'both', 'visual-2', 'spill'].map(id => galleryPhoto(id)), nextCursor: 'visual-next' }
  })
  await f.dispatch('sourcing-run-start', { operationId: id, skillId: 'warm-human-life', query: 'hybrid', mode: 'unsplash-api' })
  const run = await f.settled(id)
  assert.equal(run.status, 'complete')
  assert.equal(run.searchMode, 'hybrid')
  assert.deepEqual(candidatePhotoIds(run), ['both', 'visual-1', 'keyword-1', 'visual-2', 'keyword-2'])
  assert.deepEqual(run.candidates.map(candidate => candidate.retrievalSource), ['both', 'visual', 'keyword', 'visual', 'keyword'])
  assert.ok(run.candidates.every(candidate => candidate.canFindRelated && candidate.status === 'passed'))
  assert.equal(run.hasMore, true)
})

test('public visual retrieval excludes Plus and prefers portrait while retaining landscape backfill', async t => {
  const f = await hybridFixture(t), id = randomUUID()
  f.config.limits.pageSize = 3
  f.config.limits.sourcingVisualSeedLimit = 1
  t.mock.method(f.session.api, 'createVisualSearch', async () => 'portrait-session')
  const landscape = { ...galleryPhoto('landscape'), width: 180, height: 120 }
  t.mock.method(f.session.api, 'photos', async (scope: GalleryPhotoScope) => {
    assert.equal(scope.kind, 'visual')
    return { items: [landscape, galleryPhoto('paid', true), galleryPhoto('portrait')], nextCursor: null }
  })
  await f.dispatch('sourcing-run-start', { operationId: id, skillId: 'warm-human-life', query: 'portrait', mode: 'unsplash-api', searchMode: 'visual' })
  const run = await f.settled(id)
  assert.equal(run.status, 'complete')
  assert.deepEqual(candidatePhotoIds(run), ['portrait', 'landscape'])
  assert.ok(run.candidates.every(candidate => candidate.retrievalSource === 'visual'))
  assert.equal(run.hasMore, false)
})

test('visual seed selection ranks positive S then A then ungraded and rejects negative or foreign IDs', async t => {
  const f = await hybridFixture(t)
  const skill = await addSampleGroups(f, [
    { role: 'positive', prefix: 'ungraded', count: 1 }, { role: 'positive', prefix: 'a', grade: 'A', count: 1 },
    { role: 'negative', prefix: 'negative', grade: 'S', count: 1 }, { role: 'positive', prefix: 's', grade: 'S', count: 1 },
  ])
  const expected = ['s-1.png', 'a-1.png', 'ungraded-1.png'].map(name => skill.samples.find(sample => sample.name === name)!)
  const prepare = t.mock.method(f.files, 'visualSearchImage')
  const upload = t.mock.method(f.session.api, 'createVisualSearch', async () => `seed-${prepare.mock.callCount()}`)
  t.mock.method(f.session.api, 'photos', async () => ({ items: [], nextCursor: null }))
  const id = randomUUID()
  await f.dispatch('sourcing-run-start', { operationId: id, skillId: skill.id, query: 'seed order', mode: 'unsplash-api', searchMode: 'visual' })
  assert.equal((await f.settled(id)).status, 'complete')
  assert.deepEqual(prepare.mock.calls.map(call => call.arguments[0].digest), expected.map(sample => f.domain.authorizedImage(sample.imageId, f.actor).image.blob.digest))
  assert.equal(upload.mock.callCount(), 3)
  const explicitId = randomUUID(), selected = expected[1]!
  await f.dispatch('sourcing-run-start', { operationId: explicitId, skillId: skill.id, query: 'explicit', mode: 'unsplash-api', searchMode: 'visual', seedImageId: selected.imageId })
  assert.equal((await f.settled(explicitId)).seedImageId, selected.imageId)
  assert.equal(prepare.mock.callCount(), 4)
  assert.equal(prepare.mock.calls[3]?.arguments[0].digest, f.domain.authorizedImage(selected.imageId, f.actor).image.blob.digest)
  for (const seedImageId of [skill.samples.find(sample => sample.role === 'negative')!.imageId, 'foreign-image']) {
    await assert.rejects(f.dispatch('sourcing-run-start', { operationId: randomUUID(), skillId: skill.id, query: 'invalid', mode: 'unsplash-api', searchMode: 'visual', seedImageId }), conflict)
  }
})

test('explicit visual continuation reuses its upload UUID and drains buffered spill before fetching the cursor', async t => {
  const f = await hybridFixture(t), id = randomUUID()
  f.config.limits.pageSize = 2
  let uploads = 0
  t.mock.method(f.session.api, 'createVisualSearch', async () => `session-${++uploads}`)
  const listing = t.mock.method(f.session.api, 'photos', async (scope: GalleryPhotoScope, cursor: string | null, pageSize: number) => {
    assert.equal(pageSize, 30)
    assert.deepEqual(scope, { kind: 'visual', visualSearchId: 'session-1' })
    if (cursor === null) return { items: ['one', 'two', 'three', 'four'].map(id => galleryPhoto(id)), nextCursor: 'first-next' }
    assert.equal(cursor, 'first-next')
    return { items: [galleryPhoto('five')], nextCursor: null }
  })
  const seedImageId = builtinSourcingSkills[0]!.samples[1]!.imageId
  await f.dispatch('sourcing-run-start', { operationId: id, skillId: 'warm-human-life', query: 'reuse', mode: 'unsplash-api', searchMode: 'visual', seedImageId })
  assert.deepEqual(candidatePhotoIds(await f.settled(id)), ['one', 'two'])
  assert.equal(uploads, 1)
  await f.dispatch('sourcing-run-more', { id })
  assert.deepEqual(candidatePhotoIds(await f.settled(id)), ['one', 'two', 'three', 'four'])
  assert.equal(listing.mock.callCount(), 1)
  await f.dispatch('sourcing-run-more', { id })
  const run = await f.settled(id)
  assert.equal(run.status, 'complete')
  assert.deepEqual(candidatePhotoIds(run), ['one', 'two', 'three', 'four', 'five'])
  assert.equal(uploads, 1)
  assert.equal(listing.mock.callCount(), 2)
  assert.equal(run.hasMore, false)
})

test('automatic visual seeds interleave their first results, rotate priority and reuse bounded per-seed buffers', async t => {
  const f = await hybridFixture(t), id = randomUUID()
  f.config.limits.pageSize = 6
  let uploads = 0
  t.mock.method(f.session.api, 'createVisualSearch', async () => `fair-${++uploads}`)
  const listing = t.mock.method(f.session.api, 'photos', async (scope: GalleryPhotoScope, cursor: string | null, size: number) => {
    assert.equal(scope.kind, 'visual')
    if (scope.kind !== 'visual') assert.fail('Expected visual scope')
    assert.equal(cursor, null)
    assert.equal(size, 30)
    return { items: Array.from({ length: 30 }, (_, index) => galleryPhoto(`${scope.visualSearchId}-${index + 1}`)), nextCursor: 'seed-next' }
  })
  await f.dispatch('sourcing-run-start', { operationId: id, skillId: 'warm-human-life', query: 'fair seeds', mode: 'unsplash-api', searchMode: 'visual' })
  const first = await f.settled(id)
  assert.deepEqual(candidatePhotoIds(first), ['fair-1-1', 'fair-2-1', 'fair-3-1', 'fair-1-2', 'fair-2-2', 'fair-3-2'])
  assert.equal(uploads, 3)
  assert.equal(listing.mock.callCount(), 3)
  const state = z.object({ visualSessions: z.array(z.object({ seedImageId: z.string(), visualSearchId: z.string(), buffer: z.array(z.object({ id: z.string() })) })), activeVisualIndex: z.number() }).parse(savedRetrieval(f, id).searchState)
  assert.deepEqual(state.visualSessions.map(session => session.seedImageId), builtinSourcingSkills[0]!.samples.slice(0, 3).map(sample => sample.imageId))
  assert.deepEqual(state.visualSessions.map(session => [session.visualSearchId, session.buffer.length]), [['fair-1', 20], ['fair-2', 20], ['fair-3', 20]])
  assert.equal(state.activeVisualIndex, 1)
  await f.dispatch('sourcing-run-more', { id })
  const second = await f.settled(id)
  assert.deepEqual(candidatePhotoIds(second).slice(6), ['fair-2-3', 'fair-3-3', 'fair-1-3', 'fair-2-4', 'fair-3-4', 'fair-1-4'])
  assert.equal(uploads, 3)
  assert.equal(listing.mock.callCount(), 3)
  assert.equal(second.hasMore, true)
})

for (const code of ['source-protocol-error', 'source-access-check']) test(`hybrid visual ${code} ${code === 'source-access-check' ? 'stops without fallback' : 'records diagnostics and backfills keywords'}`, async t => {
  const f = await hybridFixture(t), id = randomUUID()
  f.config.limits.pageSize = 4
  t.mock.method(f.session.api, 'createVisualSearch', async () => { throw new MediaError(code, 'gallery', true, 'Unavailable.', 'Retry.') })
  let keywordPages = 0
  t.mock.method(f.session.api, 'photos', async (scope: GalleryPhotoScope, cursor: string | null, pageSize: number) => {
    assert.equal(scope.kind, 'search')
    assert.equal(pageSize, 6)
    keywordPages++
    assert.equal(cursor, keywordPages === 1 ? null : 'keyword-next')
    return { items: [galleryPhoto(`keyword-${keywordPages}-1`), galleryPhoto(`keyword-${keywordPages}-2`)], nextCursor: keywordPages === 1 ? 'keyword-next' : null }
  })
  await f.dispatch('sourcing-run-start', { operationId: id, skillId: 'warm-human-life', query: 'fallback', mode: 'unsplash-api' })
  const run = await f.settled(id)
  if (code === 'source-access-check') {
    assert.equal(run.status, 'error')
    assert.equal(run.issue, code)
    assert.equal(run.retrievalNotice, undefined)
    assert.equal(run.candidates.length, 0)
    assert.equal(keywordPages, 1)
    assert.equal(f.vision.calls.length, 0)
    assert.equal(f.repository.manifest(`sourcing:retrieval:${id}`), undefined)
  } else {
    assert.equal(run.status, 'complete')
    assert.equal(run.retrievalNotice, 'visual-fallback-keyword')
    assert.equal(run.retrievalIssue, code)
    assert.equal(run.candidates.length, 4)
    assert.equal(keywordPages, 2)
    assert.equal(z.object({ visualIssue: z.string() }).parse(f.repository.manifest(`sourcing:retrieval:${id}`)?.state).visualIssue, code)
  }
})

test('multi-seed visual search tolerates partial seed failures and retries transient timeouts before falling back', async t => {
  const f = await hybridFixture(t)
  f.config.limits.pageSize = 4
  f.config.limits.retryDelayMs = 0
  let uploads = 0
  t.mock.method(f.session.api, 'createVisualSearch', async () => {
    uploads++
    if (uploads === 1) return 'seed-ok-1'
    throw new MediaError('source-request-timeout', 'gallery', true, 'Timed out.', 'Retry.')
  })
  t.mock.method(f.session.api, 'photos', async (scope: GalleryPhotoScope) => {
    if (scope.kind === 'search') return { items: [galleryPhoto('keyword-1'), galleryPhoto('keyword-2')], nextCursor: null }
    if (scope.kind === 'visual' && scope.visualSearchId === 'seed-ok-1') {
      return { items: [galleryPhoto('visual-seed-1-a'), galleryPhoto('visual-seed-1-b')], nextCursor: null }
    }
    return { items: [], nextCursor: null }
  })
  const partialId = randomUUID()
  await f.dispatch('sourcing-run-start', { operationId: partialId, skillId: 'warm-human-life', query: 'partial seed tolerance', mode: 'unsplash-api' })
  const partial = await f.settled(partialId)
  assert.equal(partial.status, 'complete')
  assert.equal(partial.retrievalNotice, undefined)
  assert.equal(partial.retrievalIssue, undefined)
  assert.ok(candidatePhotoIds(partial).includes('visual-seed-1-a'))
  assert.ok(candidatePhotoIds(partial).includes('visual-seed-1-b'))

  const retryFixture = await hybridFixture(t)
  retryFixture.config.limits.pageSize = 2
  retryFixture.config.limits.retryDelayMs = 0
  let retryAttempts = 0
  t.mock.method(retryFixture.session.api, 'createVisualSearch', async () => {
    retryAttempts++
    if (retryAttempts === 1) throw new MediaError('source-request-timeout', 'gallery', true, 'Timed out.', 'Retry.')
    return `seed-recovered-${retryAttempts}`
  })
  t.mock.method(retryFixture.session.api, 'photos', async (scope: GalleryPhotoScope) => {
    if (scope.kind === 'search') return { items: [galleryPhoto('keyword-retry-1')], nextCursor: null }
    if (scope.kind === 'visual') return { items: [galleryPhoto(`visual-recovered-${scope.visualSearchId}`)], nextCursor: null }
    return { items: [], nextCursor: null }
  })
  const retryId = randomUUID()
  const singleSeed = builtinSourcingSkills[0]!.samples[0]!.imageId
  await retryFixture.dispatch('sourcing-run-start', { operationId: retryId, skillId: 'warm-human-life', query: 'retry seed', mode: 'unsplash-api', seedImageId: singleSeed })
  const recovered = await retryFixture.settled(retryId)
  assert.equal(recovered.status, 'complete')
  assert.equal(recovered.retrievalNotice, undefined)
  assert.equal(recovered.retrievalIssue, undefined)
  assert.equal(retryAttempts, 2)
  assert.ok(candidatePhotoIds(recovered).includes('visual-recovered-seed-recovered-2'))

  const allFailFixture = await hybridFixture(t)
  allFailFixture.config.limits.pageSize = 2
  allFailFixture.config.limits.retryDelayMs = 0
  t.mock.method(allFailFixture.session.api, 'createVisualSearch', async () => {
    throw new MediaError('source-request-timeout', 'gallery', true, 'Timed out.', 'Retry.')
  })
  t.mock.method(allFailFixture.session.api, 'photos', async (scope: GalleryPhotoScope) => {
    assert.equal(scope.kind, 'search')
    return { items: [galleryPhoto('keyword-only-1'), galleryPhoto('keyword-only-2')], nextCursor: null }
  })
  const fallbackId = randomUUID()
  await allFailFixture.dispatch('sourcing-run-start', { operationId: fallbackId, skillId: 'warm-human-life', query: 'all timeout', mode: 'unsplash-api' })
  const fallback = await allFailFixture.settled(fallbackId)
  assert.equal(fallback.status, 'complete')
  assert.equal(fallback.retrievalNotice, 'visual-fallback-keyword')
  assert.equal(fallback.retrievalIssue, 'source-request-timeout')
})

test('hybrid without positive samples uses one keyword page and pure visual mode rejects the same Skill', async t => {
  const f = await hybridFixture(t), id = randomUUID()
  const upload = t.mock.method(f.session.api, 'createVisualSearch', async () => { assert.fail('No positive sample exists') })
  const listing = t.mock.method(f.session.api, 'photos', async (scope: GalleryPhotoScope) => { assert.equal(scope.kind, 'search'); return { items: [], nextCursor: 'more-keywords' } })
  await f.dispatch('sourcing-run-start', { operationId: id, skillId: documentarySkill.id, query: 'no samples', mode: 'unsplash-api' })
  const run = await f.settled(id)
  assert.equal(run.retrievalNotice, 'no-positive-samples')
  assert.equal(run.status, 'complete')
  assert.equal(listing.mock.callCount(), 1)
  assert.equal(upload.mock.callCount(), 0)
  await assert.rejects(f.dispatch('sourcing-run-start', { operationId: randomUUID(), skillId: documentarySkill.id, query: 'no samples', mode: 'unsplash-api', searchMode: 'visual' }), conflict)
})

test('custom visual seeds upload a compact JPEG and pure visual failures do not fall back', async t => {
  const f = await hybridFixture(t), skill = await addSampleGroups(f, [{ role: 'positive', prefix: 'upload', count: 1 }])
  const sample = skill.samples[0]!, large = await local(f.root, 'large.png', await image(900, 700, '#15684b'))
  const withLarge = skillResponse.parse(await f.dispatch('sourcing-skill-add-samples', { id: skill.id, revision: skill.revision, role: 'positive', files: [large] })).skill
  const seed = withLarge.samples.find(item => item.name === 'large.png')!
  const upload = t.mock.method(f.session.api, 'createVisualSearch', async (file: { bytes: Uint8Array; mime: string }) => {
    assert.equal(file.mime, 'image/jpeg')
    const info = await sharp(file.bytes).metadata()
    assert.equal(info.format, 'jpeg')
    assert.equal(info.width, 640)
    assert.ok(info.height! <= 640)
    throw new MediaError('source-protocol-error', 'gallery', false, 'Unavailable.', 'Retry.')
  })
  const listing = t.mock.method(f.session.api, 'photos', async () => { assert.fail('Pure visual errors must not fetch keywords') })
  const id = randomUUID()
  await f.dispatch('sourcing-run-start', { operationId: id, skillId: skill.id, query: 'upload', mode: 'unsplash-api', searchMode: 'visual', seedImageId: seed.imageId })
  const run = await f.settled(id)
  assert.equal(run.status, 'error')
  assert.equal(run.issue, 'source-protocol-error')
  assert.equal(run.retrievalNotice, undefined)
  assert.equal(upload.mock.callCount(), 1)
  assert.equal(listing.mock.callCount(), 0)
  assert.ok(sample)
})

test('related expansion shares review budgets, filters duplicates and Plus, and keeps main search continuation', async t => {
  const f = await hybridFixture(t), id = randomUUID()
  f.config.limits.pageSize = 4
  const seed = galleryPhoto('seed'), landscape = { ...galleryPhoto('related-landscape'), width: 180, height: 120 }
  const relatedCalls: { cursor: string | null; size: number }[] = []
  t.mock.method(f.session.api, 'photos', async (scope: GalleryPhotoScope, cursor: string | null, size: number) => {
    if (scope.kind === 'search') return { items: [seed], nextCursor: 'main-next' }
    assert.deepEqual(scope, { kind: 'related', photoId: 'seed' })
    relatedCalls.push({ cursor, size })
    return cursor === null
      ? { items: [seed, galleryPhoto('paid-related', true), landscape, galleryPhoto('related-portrait')], nextCursor: 'related-next' }
      : { items: [galleryPhoto('related-portrait'), galleryPhoto('related-last')], nextCursor: null }
  })
  await f.dispatch('sourcing-run-start', { operationId: id, skillId: documentarySkill.id, query: 'related', mode: 'unsplash-api' })
  const original = await f.settled(id), candidate = original.candidates[0]!, before = savedRetrieval(f, id)
  await f.dispatch('sourcing-run-related', { id, candidateId: candidate.id })
  const run = await f.settled(id)
  assert.equal(run.status, 'complete')
  assert.deepEqual(candidatePhotoIds(run), ['seed', 'related-portrait', 'related-last', 'related-landscape'])
  assert.deepEqual(run.candidates.slice(1).map(candidate => candidate.retrievalSource), ['related', 'related', 'related'])
  assert.equal(run.skippedDuplicateCount, 2)
  assert.equal(run.candidates[0]?.canFindRelated, false)
  assert.equal(savedRetrieval(f, id).nextPage, before.nextPage)
  assert.deepEqual(savedRetrieval(f, id).searchState, before.searchState)
  assert.equal(run.hasMore, true)
  assert.deepEqual(relatedCalls, [{ cursor: null, size: 4 }, { cursor: 'related-next', size: 4 }])
  await assert.rejects(f.dispatch('sourcing-run-related', { id, candidateId: candidate.id }), conflict)
  assert.equal(f.vision.calls.length, 4)
})

for (const status of ['blocked', 'style-rejected', 'local'] as const) test(`related expansion rejects ${status} candidates`, async t => {
  const session = isolatedSession(), bytes = await image(60, 90, '#185366')
  t.mock.method(session.api, 'photos', async () => ({ items: [galleryPhoto('rejected')], nextCursor: null }))
  t.mock.method(session.media, 'request', async () => ({ status: 200, bytes, headers: { 'content-type': 'image/png' } }))
  const f = await fixture(t, { unsplash: session, reply: () => status === 'blocked' ? blocked : status === 'style-rejected' ? { ...pass, style: violation } : pass })
  const id = randomUUID(), files = status === 'local' ? [await local(f.root, 'local.png', bytes)] : []
  await f.dispatch('sourcing-run-start', { operationId: id, skillId: documentarySkill.id, query: 'reject related', mode: status === 'local' ? 'local' : 'unsplash-api', ...(files.length ? { files } : {}) })
  const candidate = (await f.settled(id)).candidates[0]!
  assert.equal(candidate.status, status === 'local' ? 'passed' : status)
  if (status === 'local') assert.equal(candidate.canFindRelated, undefined)
  await assert.rejects(f.dispatch('sourcing-run-related', { id, candidateId: candidate.id }), conflict)
})


async function startHistoryRun(f: SourcingFixture, fields: Record<string, string | boolean | number> = {}) {
  const id = randomUUID()
  await f.dispatch('sourcing-run-start', { operationId: id, skillId: documentarySkill.id, query: 'history', mode: 'unsplash-api', searchMode: 'keyword', ...fields })
  return await f.settled(id)
}

const historyViewSchema = z.object({
  entries: z.array(z.object({ sourceKey: z.string(), outcome: z.string(), criteriaDigest: z.string().optional(), policyVersion: z.string().optional() })),
  keywordCursors: z.record(z.string(), z.object({ cursor: z.string(), updatedAt: z.string() })),
  visualSessions: z.record(z.string(), z.object({ visualSearchId: z.string(), cursor: z.string(), updatedAt: z.string() })),
})
function historySnapshot(f: SourcingFixture, skillId = String(documentarySkill.id)) {
  return historyViewSchema.parse(f.repository.manifest(`sourcing:history:${skillId}`)?.state)
}
async function replaceHistory(f: SourcingFixture, value: unknown, skillId = String(documentarySkill.id)) {
  const aggregateId = `sourcing:history:${skillId}`
  const revision = f.repository.manifest(aggregateId)?.revision ?? 0
  await f.repository.commit({ aggregateId, expectedRevision: revision, operationId: randomUUID(), request: {}, records: [], state: toJson(value) })
}

test('cross-run history filters photo identity before media review despite changed CDN URLs, survives run deletion and supports reset and duplicate override', async t => {
  const f = await hybridFixture(t)
  f.config.limits.pageSize = 1
  let phase = 0
  const listing = t.mock.method(f.session.api, 'photos', async (_scope: GalleryPhotoScope, cursor: string | null) => {
    if (phase === 1 && cursor === 'duplicates-next') return { items: [galleryPhoto('fresh-photo')], nextCursor: null }
    const item = { ...galleryPhoto('same-identity'), referenceUrl: `https://images.unsplash.com/changed?w=${phase + 1}&fit=crop` }
    return { items: [item], nextCursor: phase === 1 ? 'duplicates-next' : null }
  })
  const first = await startHistoryRun(f)
  assert.equal(first.candidates.length, 1)
  await f.dispatch('sourcing-run-delete', { id: first.id })
  phase = 1
  const next = await startHistoryRun(f)
  assert.deepEqual(candidatePhotoIds(next), ['fresh-photo'])
  assert.equal(next.skippedDuplicateCount, 1)
  assert.equal(f.vision.calls.length, 2)
  assert.equal(listing.mock.callCount(), 3)
  phase = 2
  const duplicate = await startHistoryRun(f, { allowDuplicates: true })
  assert.equal(duplicate.allowDuplicates, true)
  assert.deepEqual(candidatePhotoIds(duplicate), ['same-identity'])
  const reset = await f.dispatch('sourcing-skill-reset-history', { id: documentarySkill.id })
  assert.deepEqual(reset, { reset: true, cleared: 2 })
  assert.equal(historySnapshot(f).entries.length, 0)
  const afterReset = await startHistoryRun(f)
  assert.deepEqual(candidatePhotoIds(afterReset), ['same-identity'])
  assert.equal(f.vision.calls.length, 4)
})

test('duplicate-only pages stop after the configured refill budget without downloading or reviewing old photos', async t => {
  const f = await hybridFixture(t)
  f.config.limits.pageSize = 1
  f.config.limits.sourcingDuplicateSkipPages = 2
  let phase = 0, pages = 0
  const listing = t.mock.method(f.session.api, 'photos', async () => ({ items: [galleryPhoto('budget-seen')], nextCursor: phase ? `duplicate-${++pages}` : null }))
  await startHistoryRun(f)
  phase = 1
  const run = await startHistoryRun(f)
  assert.equal(run.status, 'complete')
  assert.equal(run.candidates.length, 0)
  assert.equal(run.skippedDuplicateCount, 1)
  assert.equal(listing.mock.callCount(), 4)
  assert.equal(f.vision.calls.length, 1)
})

for (const continuation of ['valid', 'expired', 'invalid'] as const) test(`cross-run keyword ${continuation} continuation resumes or restarts within the same search scope`, async t => {
  const f = await hybridFixture(t)
  f.config.limits.pageSize = 1
  let phase = 0
  const listing = t.mock.method(f.session.api, 'photos', async (_scope: GalleryPhotoScope, cursor: string | null) => {
    if (!phase) return { items: [galleryPhoto('cursor-first')], nextCursor: 'saved-keyword' }
    if (continuation === 'invalid' && cursor === 'saved-keyword') throw new MediaError('source-continuation-invalid', 'gallery', false, 'Expired cursor.', 'Restart search.')
    return { items: [galleryPhoto('cursor-second')], nextCursor: null }
  })
  await startHistoryRun(f)
  if (continuation === 'expired') {
    const raw = z.object({ keywordCursors: z.record(z.string(), z.object({ updatedAt: z.string() }).passthrough()) }).passthrough().parse(f.repository.manifest(`sourcing:history:${documentarySkill.id}`)?.state)
    for (const cursor of Object.values(raw.keywordCursors)) cursor.updatedAt = '2000-01-01T00:00:00.000Z'
    await replaceHistory(f, raw)
  }
  phase = 1
  const run = await startHistoryRun(f)
  assert.deepEqual(candidatePhotoIds(run), ['cursor-second'])
  assert.deepEqual(listing.mock.calls.map(call => call.arguments[1]), continuation === 'valid' ? [null, 'saved-keyword'] : continuation === 'expired' ? [null, null] : [null, 'saved-keyword', null])
  assert.deepEqual(historySnapshot(f).keywordCursors, {})
})

test('cross-run rejected history binds visual criteria and policy while a rename or query change keeps the rejection', async t => {
  const f = await hybridFixture(t, false, () => blocked)
  t.mock.method(f.session.api, 'photos', async () => ({ items: [galleryPhoto('rejected-identity')], nextCursor: null }))
  assert.equal((await startHistoryRun(f)).candidates[0]?.status, 'blocked')
  assert.equal((await startHistoryRun(f)).candidates.length, 0)
  const renamed = skillResponse.parse(await f.dispatch('sourcing-skill-save', { id: documentarySkill.id, revision: 1, criteria: { ...documentarySkill.criteria, name: 'Renamed Skill', queries: ['new query'] } })).skill
  assert.equal((await startHistoryRun(f)).candidates.length, 0)
  const changed = skillResponse.parse(await f.dispatch('sourcing-skill-save', { id: renamed.id, revision: renamed.revision, criteria: { ...renamed.criteria, subject: 'A changed visual subject.' } })).skill
  assert.equal((await startHistoryRun(f)).candidates[0]?.status, 'blocked')
  assert.equal(changed.revision, 3)
  const raw = z.object({ entries: z.array(z.object({ policyVersion: z.string().optional() }).passthrough()) }).passthrough().parse(f.repository.manifest(`sourcing:history:${documentarySkill.id}`)?.state)
  for (const entry of raw.entries) entry.policyVersion = 'previous-policy'
  await replaceHistory(f, raw)
  assert.equal((await startHistoryRun(f)).candidates[0]?.status, 'blocked')
  assert.equal(f.vision.calls.length, 3)
  assert.equal(historySnapshot(f).entries[0]?.policyVersion, sourcingPolicyVersion)
})

test('cross-run media failures are retryable and never become persistent rejection history', async t => {
  const f = await hybridFixture(t)
  t.mock.method(f.session.api, 'photos', async () => ({ items: [galleryPhoto('retryable-identity')], nextCursor: null }))
  let failed = true
  const media = t.mock.method(f.session.media, 'request', async () => {
    if (failed) throw new MediaError('source-protocol-error', 'gallery', true, 'Temporary failure.', 'Retry.')
    return { status: 200, bytes: f.bytes, headers: { 'content-type': 'image/png' } }
  })
  assert.equal((await startHistoryRun(f)).candidates[0]?.status, 'error')
  failed = false
  const retried = await startHistoryRun(f)
  assert.equal(retried.candidates[0]?.status, 'passed')
  assert.equal(media.mock.callCount(), 2)
  assert.equal(f.vision.calls.length, 1)
  assert.deepEqual(historySnapshot(f).entries.map(entry => entry.outcome), ['passed'])
})

test('same-Skill concurrent tasks claim photo identities before review and cancellation releases claims without history', { timeout: 10000 }, async t => {
  const entered = Promise.withResolvers<void>(), release = Promise.withResolvers<void>()
  t.after(() => release.resolve())
  let hold = true
  const f = await hybridFixture(t, false, async () => { if (hold) { entered.resolve(); await release.promise }; return pass })
  t.mock.method(f.session.api, 'photos', async () => ({ items: [galleryPhoto('concurrent-identity')], nextCursor: null }))
  const id = randomUUID()
  await f.dispatch('sourcing-run-start', { operationId: id, skillId: documentarySkill.id, query: 'first concurrent', mode: 'unsplash-api', searchMode: 'keyword' })
  await entered.promise
  const competing = await startHistoryRun(f, { query: 'second concurrent' })
  assert.equal(competing.candidates.length, 0)
  assert.equal(competing.skippedDuplicateCount, 1)
  assert.equal(f.vision.calls.length, 1)
  const stopping = f.dispatch('sourcing-run-stop', { id })
  release.resolve()
  assert.equal(runResponse.parse(await stopping).run.status, 'stopped')
  hold = false
  const retry = await startHistoryRun(f)
  assert.equal(retry.candidates[0]?.status, 'passed')
  assert.equal(f.vision.calls.length, 2)
})

test('crop handoff remains excluded after criteria edits and bounded history evicts soft entries first', async t => {
  const f = await hybridFixture(t)
  f.config.limits.sourcingHistoryMaxEntries = 1
  let id = 'hard-identity'
  t.mock.method(f.session.api, 'photos', async () => ({ items: [galleryPhoto(id)], nextCursor: null }))
  const run = await startHistoryRun(f)
  const candidate = run.candidates[0]
  assert.ok(candidate)
  await f.dispatch('sourcing-handoff-crop', { id: run.id, operationId: randomUUID(), name: 'Hard exclusion', candidateIds: [candidate.id] })
  await f.dispatch('sourcing-skill-save', { id: documentarySkill.id, revision: 1, criteria: { ...documentarySkill.criteria, subject: 'New visual conditions.' } })
  id = 'soft-identity'
  await startHistoryRun(f)
  assert.deepEqual(historySnapshot(f).entries.map(entry => [entry.sourceKey, entry.outcome]), [[contentDigest('hard-identity'), 'handed-off']])
  await f.dispatch('sourcing-run-delete', { id: run.id })
  id = 'hard-identity'
  const excluded = await startHistoryRun(f)
  assert.equal(excluded.candidates.length, 0)
  assert.equal(excluded.skippedDuplicateCount, 1)
})

test('Unsplash provider-backed Skill samples are excluded by photo identity before candidate download', async t => {
  const f = await hybridFixture(t)
  f.config.limits.sourcingReviewReferenceSamples = 0
  const saved = importedRecords(f.actor.profileId, f.actor, await f.files.importBytes(f.bytes, 'image/png'), { kind: 'provider', providerId: 'unsplash', providerAssetId: 'sample-identity', accountIdentity: 'public', description: 'Saved Unsplash sample', obtainedAt: new Date().toISOString() }, 'references-only')
  const aggregateId = `sourcing:skill:${documentarySkill.id}`
  const skill = { ...documentarySkill, revision: 2, samples: [{ imageId: saved.image.id, name: 'Source sample', role: 'positive', grade: 'S' }] }
  await f.repository.commit({ aggregateId, expectedRevision: f.repository.manifest(aggregateId)!.revision, operationId: randomUUID(), request: {}, records: saved.records, state: toJson(skill) })
  t.mock.method(f.session.api, 'photos', async () => ({ items: [galleryPhoto('sample-identity')], nextCursor: null }))
  const media = t.mock.method(f.session.media, 'request', async () => { assert.fail('A known Skill sample must not be downloaded') })
  const run = await startHistoryRun(f)
  assert.equal(run.candidates.length, 0)
  assert.equal(run.skippedDuplicateCount, 1)
  assert.equal(media.mock.callCount(), 0)
  assert.equal(f.vision.calls.length, 0)
})

test('visual history rotates automatic positive seeds and resumes only the matching saved visual session', async t => {
  const f = await hybridFixture(t)
  f.config.limits.pageSize = 1
  f.config.limits.sourcingVisualSeedLimit = 1
  const seeds = builtinSourcingSkills[0]!.samples.filter(sample => sample.role === 'positive')
  const uploaded: string[] = []
  t.mock.method(f.session.api, 'createVisualSearch', async () => { const id = `visual-history-${uploaded.length + 1}`; uploaded.push(id); return id })
  const listing = t.mock.method(f.session.api, 'photos', async (scope: GalleryPhotoScope, cursor: string | null) => {
    assert.equal(scope.kind, 'visual')
    if (scope.kind !== 'visual') assert.fail('Expected visual search')
    return { items: [galleryPhoto(`${scope.visualSearchId}-${cursor ?? 'first'}`)], nextCursor: cursor ? null : 'visual-next' }
  })
  const first = await startHistoryRun(f, { skillId: 'warm-human-life', searchMode: 'visual' })
  const second = await startHistoryRun(f, { skillId: 'warm-human-life', searchMode: 'visual' })
  assert.equal(first.candidates.length, 1)
  assert.equal(second.candidates.length, 1)
  const secondState = z.object({ searchState: z.object({ visualSessions: z.array(z.object({ seedImageId: z.string() })) }) }).parse(f.repository.manifest(`sourcing:run:${second.id}`)?.state)
  assert.equal(secondState.searchState.visualSessions[0]?.seedImageId, seeds[1]?.imageId)
  await startHistoryRun(f, { skillId: 'warm-human-life', searchMode: 'visual', seedImageId: seeds[0]!.imageId })
  assert.deepEqual(uploaded, ['visual-history-1', 'visual-history-2'])
  assert.deepEqual(listing.mock.calls.map(call => call.arguments[1]), [null, null, 'visual-next'])
  const reset = await f.dispatch('sourcing-skill-reset-history', { id: 'warm-human-life' })
  assert.deepEqual(reset, { reset: true, cleared: 3 })
  assert.deepEqual(historySnapshot(f, 'warm-human-life').visualSessions, {})
})

for (const mode of ['invalid', 'access-check'] as const) test(`cross-run visual ${mode} history ${mode === 'invalid' ? 'restarts with a fresh session' : 'stops without retry'}`, async t => {
  const f = await hybridFixture(t)
  f.config.limits.pageSize = 1
  let uploads = 0
  t.mock.method(f.session.api, 'createVisualSearch', async () => `recovered-${++uploads}`)
  const seedImageId = builtinSourcingSkills[0]!.samples[0]!.imageId
  const listing = t.mock.method(f.session.api, 'photos', async (scope: GalleryPhotoScope, cursor: string | null) => {
    if (cursor) throw new MediaError(mode === 'invalid' ? 'source-continuation-invalid' : 'source-access-check', 'gallery', false, 'Saved session unavailable.', 'Restart or complete source access check.')
    assert.equal(scope.kind, 'visual')
    return { items: [galleryPhoto(`visual-recover-${uploads}`)], nextCursor: 'invalid-saved-cursor' }
  })
  await startHistoryRun(f, { skillId: 'warm-human-life', searchMode: 'visual', seedImageId })
  const run = await startHistoryRun(f, { skillId: 'warm-human-life', searchMode: 'visual', seedImageId })
  assert.equal(run.status, mode === 'invalid' ? 'complete' : 'error')
  assert.equal(uploads, mode === 'invalid' ? 2 : 1)
  assert.equal(listing.mock.callCount(), mode === 'invalid' ? 3 : 2)
  if (mode === 'access-check') assert.equal(run.issue, 'source-access-check')
  else assert.deepEqual(candidatePhotoIds(run), ['visual-recover-2'])
})

test('related expansion skips same-Skill history before media review and refills through duplicate pages', async t => {
  const f = await hybridFixture(t)
  f.config.limits.pageSize = 1
  let starting = true
  const listing = t.mock.method(f.session.api, 'photos', async (scope: GalleryPhotoScope, cursor: string | null) => {
    if (scope.kind === 'related') return cursor === null
      ? { items: [galleryPhoto('related-history-old')], nextCursor: 'related-continue' }
      : { items: [galleryPhoto('related-history-new')], nextCursor: null }
    return { items: [galleryPhoto(starting ? 'related-history-old' : 'related-seed')], nextCursor: null }
  })
  await startHistoryRun(f)
  starting = false
  const run = await startHistoryRun(f)
  const seed = run.candidates[0]
  assert.ok(seed)
  await f.dispatch('sourcing-run-related', { id: run.id, candidateId: seed.id })
  const expanded = await f.settled(run.id)
  assert.deepEqual(candidatePhotoIds(expanded), ['related-seed', 'related-history-new'])
  assert.equal(expanded.skippedDuplicateCount, 1)
  assert.equal(f.vision.calls.length, 3)
  assert.deepEqual(listing.mock.calls.slice(2).map(call => call.arguments[1]), [null, 'related-continue'])
})


test('independent related children run beside a pending source, share claims and keep stopping and cursors private', { timeout: 10000 }, async t => {
  const sourceEntered = Promise.withResolvers<void>(), sourceRelease = Promise.withResolvers<void>()
  const firstEntered = Promise.withResolvers<void>(), firstRelease = Promise.withResolvers<void>(), firstAborted = Promise.withResolvers<void>()
  const secondEntered = Promise.withResolvers<void>(), secondRelease = Promise.withResolvers<void>()
  t.after(() => { sourceRelease.resolve(); firstRelease.resolve(); secondRelease.resolve() })
  let reviews = 0
  const f = await hybridFixture(t, false, async (_input, _operation, bounds) => {
    const index = ++reviews
    if (index === 1) { sourceEntered.resolve(); await sourceRelease.promise; return blocked }
    if (index === 2) {
      bounds.signal?.addEventListener('abort', () => firstAborted.resolve(), { once: true })
      firstEntered.resolve(); await firstRelease.promise
    }
    if (index === 3) { secondEntered.resolve(); await secondRelease.promise }
    return pass
  })
  f.config.limits.pageSize = 1
  f.config.limits.sourcingPreviewConcurrency = 1
  const listing = t.mock.method(f.session.api, 'photos', async (scope: GalleryPhotoScope, cursor: string | null) => {
    if (scope.kind === 'search') return { items: [galleryPhoto('pending-related-seed')], nextCursor: 'parent-next' }
    assert.deepEqual(scope, { kind: 'related', photoId: 'pending-related-seed' })
    if (cursor === null) return { items: [galleryPhoto('pending-related-seed'), galleryPhoto('shared-related')], nextCursor: 'related-next' }
    if (cursor === 'related-next') return { items: [galleryPhoto('second-related')], nextCursor: 'related-last' }
    assert.equal(cursor, 'related-last')
    return { items: [galleryPhoto('last-related')], nextCursor: null }
  })
  const sourceId = randomUUID()
  await f.dispatch('sourcing-run-start', { operationId: sourceId, skillId: documentarySkill.id, query: 'independent related', mode: 'unsplash-api', searchMode: 'keyword' })
  await sourceEntered.promise
  const source = runResponse.parse(await f.dispatch('sourcing-run-read', { id: sourceId })).run, seed = source.candidates[0]!
  assert.equal(seed.status, 'pending')
  assert.equal(seed.canStartRelated, true)
  const firstId = randomUUID(), secondId = randomUUID()
  const firstInput = { operationId: firstId, id: sourceId, candidateId: seed.id }
  const first = runResponse.parse(await f.dispatch('sourcing-related-start', firstInput)).run
  await firstEntered.promise
  const second = runResponse.parse(await f.dispatch('sourcing-related-start', { operationId: secondId, id: sourceId, candidateId: seed.id })).run
  await secondEntered.promise
  assert.deepEqual(first.relatedSource, { runId: sourceId, candidateId: seed.id, name: seed.name })
  assert.deepEqual(second.relatedSource, first.relatedSource)
  assert.equal(runResponse.parse(await f.dispatch('sourcing-related-start', firstInput)).run.id, firstId)
  await assert.rejects(f.dispatch('sourcing-related-start', { ...firstInput, candidateId: randomUUID() }), conflict)
  const parentSnapshot = f.repository.manifest(`sourcing:run:${sourceId}`)
  const deniedId = randomUUID()
  await assert.rejects(f.dispatch('sourcing-related-start', { ...firstInput, operationId: deniedId }), { code: 'SOURCING_RUN_LIMIT' })
  assert.equal(f.repository.manifest(`sourcing:run:${deniedId}`), undefined)
  assert.deepEqual(f.repository.manifest(`sourcing:run:${sourceId}`), parentSnapshot)
  assert.deepEqual(candidatePhotoIds(runResponse.parse(await f.dispatch('sourcing-run-read', { id: firstId })).run), ['shared-related'])
  assert.deepEqual(candidatePhotoIds(runResponse.parse(await f.dispatch('sourcing-run-read', { id: secondId })).run), ['second-related'])
  assert.equal(savedRetrieval(f, firstId).relatedCursors?.['pending-related-seed'], 'related-next')
  assert.equal(savedRetrieval(f, secondId).relatedCursors?.['pending-related-seed'], 'related-last')
  const stopping = f.dispatch('sourcing-run-stop', { id: firstId })
  await firstAborted.promise
  assert.equal(runResponse.parse(await f.dispatch('sourcing-run-read', { id: sourceId })).run.status, 'running')
  assert.equal(runResponse.parse(await f.dispatch('sourcing-run-read', { id: secondId })).run.status, 'running')
  firstRelease.resolve()
  const stopped = runResponse.parse(await stopping).run
  assert.equal(stopped.status, 'stopped')
  assert.equal(stopped.hasMore, true)
  secondRelease.resolve()
  const completedSecond = await f.settled(secondId)
  assert.equal(completedSecond.candidates[0]?.status, 'passed')
  sourceRelease.resolve()
  assert.equal((await f.settled(sourceId)).candidates[0]?.status, 'blocked')
  await f.dispatch('sourcing-run-more', { id: firstId })
  const continuedFirst = await f.settled(firstId)
  assert.deepEqual(candidatePhotoIds(continuedFirst), ['shared-related', 'last-related'])
  assert.deepEqual(continuedFirst.candidates.map(candidate => candidate.status), ['error', 'passed'])
  assert.equal(continuedFirst.hasMore, false)
  await f.dispatch('sourcing-run-more', { id: secondId })
  const continuedSecond = await f.settled(secondId)
  assert.deepEqual(candidatePhotoIds(continuedSecond), ['second-related'])
  assert.equal(continuedSecond.hasMore, false)
  const parent = runResponse.parse(await f.dispatch('sourcing-run-read', { id: sourceId })).run
  assert.deepEqual(candidatePhotoIds(parent), ['pending-related-seed'])
  assert.equal(savedRetrieval(f, sourceId).relatedCursors, undefined)
  assert.equal(listing.mock.calls.filter(call => call.arguments[0].kind === 'search').length, 1)
  assert.equal(reviews, 4)
})

test('related children use the frozen source Skill and target, ignore its old related exhaustion and obey their own page budget', async t => {
  let reviews = 0
  const f = await hybridFixture(t, false, () => ++reviews <= 2 ? blocked : pass)
  f.config.limits.pageSize = 1
  f.config.limits.maxSearchPages = 3
  const relatedCursors: Array<string | null> = []
  t.mock.method(f.session.api, 'photos', async (scope: GalleryPhotoScope, cursor: string | null) => {
    if (scope.kind === 'search') return { items: [galleryPhoto('settled-blocked-seed')], nextCursor: null }
    assert.deepEqual(scope, { kind: 'related', photoId: 'settled-blocked-seed' })
    relatedCursors.push(cursor)
    const page = relatedCursors.length
    return { items: [galleryPhoto(`child-target-${page}`)], nextCursor: `child-target-cursor-${page}` }
  })
  const source = await startHistoryRun(f, { targetPassedCount: 2 }), seed = source.candidates[0]!
  const aggregateId = `sourcing:run:${source.id}`, saved = f.repository.manifest(aggregateId)!
  await f.repository.commit({ aggregateId, expectedRevision: saved.revision, operationId: randomUUID(), request: {}, records: [], state: { ...z.record(z.string(), z.json()).parse(saved.state), relatedCursors: { 'settled-blocked-seed': null } } })
  const current = runResponse.parse(await f.dispatch('sourcing-run-read', { id: source.id })).run
  assert.equal(current.candidates[0]?.canFindRelated, false)
  assert.equal(current.candidates[0]?.canStartRelated, true)
  await f.dispatch('sourcing-skill-save', { id: documentarySkill.id, revision: 1, criteria: { ...documentarySkill.criteria, name: 'A newer Skill', subject: 'New subject criteria.' } })
  f.config.limits.maxSearchPages = 10
  f.config.limits.pageSize = 10
  const childId = randomUUID(), input = { operationId: childId, id: source.id, candidateId: seed.id }
  await f.dispatch('sourcing-related-start', input)
  const child = await f.settled(childId)
  assert.equal(child.status, 'complete')
  assert.deepEqual(child.skill, source.skill)
  assert.equal(child.targetPassedCount, 2)
  assert.deepEqual(child.candidates.map(candidate => candidate.status), ['blocked', 'passed', 'passed'])
  assert.deepEqual(child.candidates.map(candidate => candidate.retrievalSource), ['related', 'related', 'related'])
  assert.equal(child.hasMore, false)
  assert.deepEqual(relatedCursors, [null, 'child-target-cursor-1', 'child-target-cursor-2'])
  assert.equal(savedRetrieval(f, childId).nextPage, 4)
  assert.equal(savedRetrieval(f, source.id).nextPage, 2)
  assert.ok(f.vision.calls.every(call => z.object({ criteria: z.object({ name: z.string() }) }).parse(call.usage).criteria.name === documentarySkill.criteria.name))
  await assert.rejects(f.dispatch('sourcing-run-more', { id: childId }), conflict)
  await f.dispatch('sourcing-run-delete', { id: source.id })
  assert.equal(runResponse.parse(await f.dispatch('sourcing-related-start', input)).run.id, childId)
  await f.dispatch('sourcing-run-delete', { id: childId })
  await assert.rejects(f.dispatch('sourcing-related-start', input), conflict)
})


test('sourcing execution polling isolates concurrent request text and exposes compact real activity without cloning bodies into run lists', { timeout: 10000 }, async t => {
  const entered = Promise.withResolvers<void>(), release = Promise.withResolvers<void>()
  t.after(() => release.resolve())
  let calls = 0
  const captured = new Map<string, { reasoning: string; response: string }>()
  const f = await fixture(t, { reply: async (input, _operation, bounds) => {
    const imageId = input.images[0]!.imageVersionId
    const reasoning = `Inspecting the exact supplied pixels.\n${imageId} `.repeat(20), response = `Unmodified provider response\n${imageId}`
    captured.set(input.requestId, { reasoning, response })
    await bounds.onMetadata?.({ transport: 'native-llm', request: { config: { provider: 'fixture', model: 'actual-native', maxTokens: 8192, apiKey: 'fixture-private-key' }, system: 'Actual native system instructions.', messages: [{ role: 'user', content: [{ type: 'image', attachment: { attachmentId: `attachment-${imageId}`, mediaType: 'image/png', width: 80, height: 120 } }, { type: 'text', text: 'data:image/png;base64,aGVsbG8=' }] }] }, authorization: 'Bearer fixture-private-key' })
    bounds.onOutput?.({ reasoning })
    bounds.onOutput?.({ content: response })
    if (++calls === 3) entered.resolve()
    await release.promise
    bounds.onOutput?.({ content: '\nFinal provider text.' })
    await bounds.onMetadata?.({ transport: 'native-llm', request: { config: { provider: 'fixture', model: 'actual-native', maxTokens: 8192 }, system: 'Actual native system instructions.', messages: [{ role: 'user', content: [{ type: 'image', attachment: { attachmentId: `attachment-${imageId}` } }] }] }, usage: { inputTokens: 23, outputTokens: 42 }, finish: { kind: 'stop' } })
    return pass
  } })
  f.config.limits.sourcingActivityPreviewChars = 24
  const files = await Promise.all([0, 1, 2].map(async index => await local(f.root, `trace-${index}.png`, await image(80 + index, 120, '#316a58'))))
  const first = randomUUID(), second = randomUUID()
  await f.dispatch('sourcing-run-start', { operationId: first, skillId: documentarySkill.id, query: 'first trace', mode: 'local', files: files.slice(0, 2) })
  await f.dispatch('sourcing-run-start', { operationId: second, skillId: documentarySkill.id, query: 'second trace', mode: 'local', files: files.slice(2) })
  await entered.promise
  const firstPage = sourcingExecutionListSchema.parse(await f.dispatch('sourcing-execution-list', { kind: 'model', id: first, limit: 1 }))
  assert.equal(firstPage.requests.length, 1)
  assert.ok(firstPage.nextCursor)
  const nextPage = sourcingExecutionListSchema.parse(await f.dispatch('sourcing-execution-list', { kind: 'model', id: first, cursor: firstPage.nextCursor, limit: 1 }))
  assert.equal(nextPage.requests.length, 1)
  assert.equal(nextPage.nextCursor, null)
  assert.notEqual(nextPage.requests[0]?.requestId, firstPage.requests[0]?.requestId)
  const firstRequests = [...firstPage.requests, ...nextPage.requests]
  const secondRequests = sourcingExecutionListSchema.parse(await f.dispatch('sourcing-execution-list', { kind: 'model', id: second })).requests
  assert.equal(secondRequests.length, 1)
  const { runs } = z.object({ runs: z.array(sourcingRunSchema) }).parse(await f.dispatch('sourcing-runs-list', {}))
  for (const [runId, requests] of [[first, firstRequests], [second, secondRequests]] as const) {
    const run = runs.find(item => item.id === runId)!
    assert.equal(run.activity?.activeRequests, requests.length)
    assert.equal(run.activity?.phase, 'responding')
    assert.ok(run.activity.requestId && requests.some(request => request.requestId === run.activity?.requestId))
    assert.ok(run.activity.text.length <= 24)
    assert.doesNotMatch(run.activity.text, /\s{2}|\n/u)
    for (const request of requests) {
      assert.equal(request.status, 'running')
      assert.equal(request.runId, runId)
      assert.equal(request.stage, 'original')
      assert.ok(run.candidates.some(candidate => candidate.id === request.candidateId))
      const expected = captured.get(request.requestId)!
      const { detail } = sourcingExecutionReadSchema.parse(await f.dispatch('sourcing-execution-read', { id: runId, requestId: request.requestId }))
      assert.equal(detail.reasoning, expected.reasoning)
      assert.equal(detail.response, expected.response)
      assert.equal(detail.hasReasoning, true)
      assert.equal(detail.hasResponse, true)
      assert.equal(detail.outputRecorded, true)
      assert.equal(detail.truncated, false)
      assert.partialDeepStrictEqual(detail.request, { config: { provider: 'fixture', model: 'actual-native', maxTokens: 8192 }, system: 'Actual native system instructions.' })
      assert.doesNotMatch(JSON.stringify(detail), /fixture-private-key|aGVsbG8=|Bearer /u)
      const saved = f.repository.manifest(`sourcing:request:${request.requestId}`)!
      assert.equal(saved.revision, 2)
      assert.equal(z.object({ response: z.string() }).parse(saved.state).response, '')
      assert.doesNotMatch(JSON.stringify({ run, request }), new RegExp(expected.reasoning.slice(0, 36).replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')))
    }
  }
  await assert.rejects(f.dispatch('sourcing-execution-read', { id: first, requestId: secondRequests[0]!.requestId }), { code: 'reference-unavailable' })
  await assert.rejects(f.dispatch('sourcing-execution-list', { kind: 'model', id: first, cursor: secondRequests[0]!.requestId }), { code: 'invalid-input' })
  await assert.rejects(f.tasks.dispatch('sourcing-execution-list', { kind: 'model', id: first }, { ...f.actor, kind: 'agent', sessionId: 'not-owner' }, f.signal), { code: 'owner-denied' })
  release.resolve()
  await Promise.all([f.settled(first), f.settled(second)])
  for (const [runId, requests] of [[first, firstRequests], [second, secondRequests]] as const) {
    const run = runResponse.parse(await f.dispatch('sourcing-run-read', { id: runId })).run
    assert.equal(run.activity?.phase, 'complete')
    assert.equal(run.activity?.activeRequests, 0)
    const persisted = z.object({ activity: z.object({ phase: z.literal('complete'), text: z.string(), activeRequests: z.literal(0) }) }).parse(f.repository.manifest(`sourcing:run:${runId}`)?.state)
    assert.ok(persisted.activity.text.length <= 24)
    for (const request of requests) {
      const { detail } = sourcingExecutionReadSchema.parse(await f.dispatch('sourcing-execution-read', { id: runId, requestId: request.requestId }))
      assert.equal(detail.status, 'complete')
      assert.equal(detail.response, `${captured.get(request.requestId)!.response}\nFinal provider text.`)
      assert.deepEqual(detail.result, pass)
      assert.notEqual(detail.response, JSON.stringify(detail.result))
      assert.partialDeepStrictEqual(detail.metadata, { usage: { inputTokens: 23, outputTokens: 42 }, finish: { kind: 'stop' } })
      assert.ok(detail.completedAt)
    }
  }
})

for (const outcome of ['cancelled', 'error'] as const) test(`sourcing execution ${outcome} retains partial reasoning and raw text with its accurate terminal state`, { timeout: 10000 }, async t => {
  const entered = Promise.withResolvers<void>(), release = Promise.withResolvers<void>()
  t.after(() => release.resolve())
  const f = await fixture(t, { reply: async (_input, _operation, bounds) => {
    await bounds.onMetadata?.({ request: { config: { model: 'partial-model' }, system: 'Partial request system.', messages: [] } })
    bounds.onOutput?.({ reasoning: 'Partial reasoning before interruption.' })
    bounds.onOutput?.({ content: '{"policy":' })
    entered.resolve()
    if (outcome === 'cancelled') {
      await new Promise<void>(resolve => {
        bounds.signal?.addEventListener('abort', () => resolve(), { once: true })
        release.promise.then(resolve)
      })
      return pass
    }
    await release.promise
    throw new MediaError('remote-request-failed', 'reviewing', false, 'The upstream stream failed.', 'Inspect retained partial output.')
  } })
  const source = await local(f.root, `${outcome}.png`, await image(80, 120, '#316a59')), id = randomUUID()
  await f.dispatch('sourcing-run-start', { operationId: id, skillId: documentarySkill.id, query: outcome, mode: 'local', files: [source] })
  await entered.promise
  const [request] = sourcingExecutionListSchema.parse(await f.dispatch('sourcing-execution-list', { kind: 'model', id })).requests
  assert.ok(request)
  if (outcome === 'cancelled') assert.equal(runResponse.parse(await f.dispatch('sourcing-run-stop', { id })).run.status, 'stopped')
  else { release.resolve(); await f.settled(id) }
  const { detail } = sourcingExecutionReadSchema.parse(await f.dispatch('sourcing-execution-read', { id, requestId: request.requestId }))
  assert.equal(detail.status, outcome)
  assert.equal(detail.issue, outcome === 'cancelled' ? 'cancelled' : 'remote-request-failed')
  assert.equal(detail.reasoning, 'Partial reasoning before interruption.')
  assert.equal(detail.response, '{"policy":')
  assert.equal(detail.result, undefined)
  assert.equal(detail.outputRecorded, true)
  assert.ok(detail.completedAt)
  assert.equal(f.vision.calls.length, 1)
  assert.equal(runResponse.parse(await f.dispatch('sourcing-run-read', { id })).run.activity?.activeRequests, 0)
})

test('each sourcing parser repair keeps a separate predecessor, raw response and explicit capture truncation', async t => {
  let attempts = 0
  const f = await fixture(t, { reply: async (input, _operation, bounds) => {
    const attempt = attempts++
    await bounds.onMetadata?.({ request: { config: { model: 'repair-model' }, system: 'Repair request.', messages: [] }, ...(input.outputRepair ? { outputRepair: toJson(input.outputRepair) } : {}) })
    bounds.onOutput?.({ reasoning: attempt === 0 ? 'first reasoning' : 'second reasoning' })
    bounds.onOutput?.({ content: attempt === 0 ? 'invalid response with full provider text' : JSON.stringify(pass) })
    return attempt === 0 ? {} : pass
  } })
  f.config.limits.sourcingExecutionMaxTextChars = 32
  const source = await local(f.root, 'truncated-repair.png', await image(80, 120, '#316a60')), id = randomUUID()
  await f.dispatch('sourcing-run-start', { operationId: id, skillId: documentarySkill.id, query: 'trace repairs', mode: 'local', files: [source] })
  await f.settled(id)
  const requests = sourcingExecutionListSchema.parse(await f.dispatch('sourcing-execution-list', { kind: 'model', id })).requests.sort((a, b) => a.attempt - b.attempt)
  assert.equal(requests.length, 2)
  assert.deepEqual(requests.map(request => [request.attempt, request.status]), [[0, 'error'], [1, 'complete']])
  const [first, second] = requests
  assert.ok(first && second)
  assert.notEqual(first.requestId, second.requestId)
  assert.equal(z.object({ predecessorRequestId: z.string() }).parse(f.repository.manifest(`sourcing:request:${second.requestId}`)?.state).predecessorRequestId, first.requestId)
  for (const request of requests) {
    const { detail } = sourcingExecutionReadSchema.parse(await f.dispatch('sourcing-execution-read', { id, requestId: request.requestId }))
    assert.equal(detail.truncated, true)
    assert.equal(detail.reasoning.length + detail.response.length, 32)
    assert.equal(detail.candidateId, first.candidateId)
    assert.equal(detail.imageVersionId, first.imageVersionId)
  }
  assert.throws(() => resolveConfig({ limits: { sourcingExecutionMaxTextChars: 0 } }), z.ZodError)
  assert.throws(() => resolveConfig({ limits: { sourcingActivityPreviewChars: 1001 } }), z.ZodError)
})


test('sourcing execution history requires exact image ownership and never reconstructs missing model output', async t => {
  const f = await fixture(t)
  const file = await local(f.root, 'history-owner.png', await image(80, 120, '#316a61')), id = randomUUID()
  await f.dispatch('sourcing-run-start', { operationId: id, skillId: documentarySkill.id, query: 'history inspection', mode: 'local', files: [file] })
  await f.settled(id)
  const request = sourcingExecutionListSchema.parse(await f.dispatch('sourcing-execution-list', { kind: 'model', id })).requests[0]!
  const current = sourcingExecutionReadSchema.parse(await f.dispatch('sourcing-execution-read', { id, requestId: request.requestId })).detail
  const legacyId = randomUUID(), unrelatedId = randomUUID(), finalId = randomUUID()
  const createdAt = '2026-12-03T00:00:00.000Z'
  for (const [requestId, imageVersionId, role] of [[legacyId, request.imageVersionId!, 'original'], [unrelatedId, 'unowned-image', 'preview'], [finalId, request.imageVersionId!, 'final']] as const) {
    await f.repository.commit({ aggregateId: `sourcing:request:${requestId}`, expectedRevision: 0, operationId: randomUUID(), request: {}, records: [], state: toJson({ schemaVersion: 1, descriptor: { requestId, operation: 'sourcing-review', images: [{ imageVersionId, role }] }, createdAt, attempt: 0, metadata: { request: { config: { model: 'historical-model' }, system: 'Historical system.', messages: [] } }, result: pass }) })
  }
  const listed = sourcingExecutionListSchema.parse(await f.dispatch('sourcing-execution-list', { kind: 'model', id })).requests
  assert.deepEqual(new Set(listed.map(item => item.requestId)), new Set([request.requestId, legacyId]))
  const historical = sourcingExecutionReadSchema.parse(await f.dispatch('sourcing-execution-read', { id, requestId: legacyId })).detail
  assert.equal(historical.historical, true)
  assert.equal(historical.candidateId, current.candidateId)
  assert.equal(historical.outputRecorded, false)
  assert.equal(historical.reasoning, '')
  assert.equal(historical.response, '')
  assert.equal(historical.status, 'complete')
  assert.deepEqual(historical.result, pass)
  assert.deepEqual(historical.request, { config: { model: 'historical-model' }, system: 'Historical system.', messages: [] })
  for (const requestId of [unrelatedId, finalId]) await assert.rejects(f.dispatch('sourcing-execution-read', { id, requestId }), { code: 'reference-unavailable' })
  assert.equal(f.vision.calls.length, 1)
})

test('sourcing execution recovery marks saved unfinished requests interrupted and preserves checkpointed text', async t => {
  const f = await fixture(t)
  const file = await local(f.root, 'recovery.png', await image(80, 120, '#316a62')), id = randomUUID()
  await f.dispatch('sourcing-run-start', { operationId: id, skillId: documentarySkill.id, query: 'recovery inspection', mode: 'local', files: [file] })
  await f.settled(id)
  const request = sourcingExecutionListSchema.parse(await f.dispatch('sourcing-execution-list', { kind: 'model', id })).requests[0]!
  const saved = f.repository.manifest(`sourcing:request:${request.requestId}`)!, requestId = randomUUID()
  const state = z.record(z.string(), z.json()).parse(saved.state)
  delete state.completedAt
  delete state.elapsedMs
  delete state.result
  await f.repository.commit({ aggregateId: `sourcing:request:${requestId}`, expectedRevision: 0, operationId: randomUUID(), request: {}, records: [], state: { ...state, requestId, status: 'running', reasoning: 'Checkpointed provider reasoning.', response: '{"partial":', outputRecorded: true } })
  assert.equal(sourcingExecutionReadSchema.parse(await f.dispatch('sourcing-execution-read', { id, requestId })).detail.status, 'interrupted')
  await f.tasks.reconcile()
  const detail = sourcingExecutionReadSchema.parse(await f.dispatch('sourcing-execution-read', { id, requestId })).detail
  assert.equal(detail.status, 'interrupted')
  assert.equal(detail.issue, 'review-interrupted')
  assert.equal(detail.reasoning, 'Checkpointed provider reasoning.')
  assert.equal(detail.response, '{"partial":')
  assert.equal(detail.result, undefined)
  assert.equal(z.object({ status: z.literal('interrupted') }).parse(f.repository.manifest(`sourcing:request:${requestId}`)?.state).status, 'interrupted')
  assert.equal(f.vision.calls.length, 1)
})

test('sourcing execution records the exact native dispatch with attachment references and streamed provider reasoning', async t => {
  const config = resolveConfig({ vision: { backend: 'native', provider: 'fixture', model: 'native-inspection', reasoningEffort: 'high' } })
  const dispatched: GenerateOptions[] = [], stored = new Map<string, { ref: ImageAttachmentRef; data: Uint8Array }>()
  const rawText = `\n${JSON.stringify(pass, null, 2)}\n`, reasoning = 'Actual native reasoning.\nThe candidate preserves the subject.'
  const native = new NativeVisionProvider(config, {
    llm: { async prepareCall(proposed) {
      return { config: proposed, retryPolicy: resolveRetryPolicy({ mode: 'normal', maxRetries: 0 }, 'fixture.native.retry'), adapterDefaults: {}, inputModalities: ['image'],
        async *stream(options) {
          dispatched.push(options)
          assert.equal(options.sessionId, undefined)
          yield { type: 'block-start', index: 0, blockType: 'reasoning' }
          yield { type: 'reasoning-delta', index: 0, text: reasoning }
          yield { type: 'block-end', index: 0, block: { type: 'reasoning', text: reasoning } }
          yield { type: 'block-start', index: 1, blockType: 'text' }
          yield { type: 'text-delta', index: 1, text: rawText.slice(0, 40) }
          yield { type: 'text-delta', index: 1, text: rawText.slice(40) }
          yield { type: 'block-end', index: 1, block: { type: 'text', text: rawText } }
          yield { type: 'usage', usage: { inputTokens: 140, outputTokens: 80, totalTokens: 220 } }
          yield { type: 'finish', reason: { kind: 'stop' } }
        },
      }
    } },
    attachments: {
      async saveImages(inputs) {
        return inputs.map(input => {
          const attachmentId = brandString<AttachmentId>(createHash('sha256').update(input.data).digest('hex'))
          const ref: ImageAttachmentRef = { attachmentId, mediaType: input.mediaType, bytes: input.data.byteLength, width: 80, height: 120 }
          stored.set(attachmentId, { ref, data: input.data })
          return ref
        })
      },
      async readImage(ref) { const value = stored.get(ref.attachmentId); assert.ok(value); return value },
    },
    media: { async request() { assert.fail('Local native inspection requires no network transport') } },
  })
  const f = await fixture(t, { vision: async () => native }), id = randomUUID()
  const file = await local(f.root, 'native-inspection.png', await image(80, 120, '#316a63'))
  await f.dispatch('sourcing-run-start', { operationId: id, skillId: documentarySkill.id, query: 'native execution', mode: 'local', files: [file] })
  assert.equal((await f.settled(id)).candidates[0]?.status, 'passed')
  assert.equal(dispatched.length, 1)
  const [summary] = sourcingExecutionListSchema.parse(await f.dispatch('sourcing-execution-list', { kind: 'model', id })).requests
  assert.ok(summary)
  const detail = sourcingExecutionReadSchema.parse(await f.dispatch('sourcing-execution-read', { id, requestId: summary.requestId })).detail
  const options = dispatched[0]!
  const { messages, system, signal: _signal, ...requestConfig } = options
  assert.deepEqual(detail.request, toJson({ config: requestConfig, system, messages }))
  assert.equal(detail.reasoning, reasoning)
  assert.equal(detail.response, rawText)
  assert.deepEqual(detail.result, pass)
  assert.partialDeepStrictEqual(detail.metadata, { provider: 'fixture', model: 'native-inspection', usage: { inputTokens: 140, outputTokens: 80, totalTokens: 220 }, finish: { kind: 'stop' } })
  assert.equal(detail.historical, false)
  assert.equal(detail.outputRecorded, true)
  assert.equal(detail.status, 'complete')
  assert.ok(JSON.stringify(detail.request).includes('attachmentId'))
  assert.equal(dispatched.length, 1)
})

test('sourcing operation history follows actual search and download work before switching to real model reasoning', { timeout: 10000 }, async t => {
  const searching = Promise.withResolvers<void>(), searchRelease = Promise.withResolvers<void>()
  const downloading = Promise.withResolvers<void>(), downloadRelease = Promise.withResolvers<void>()
  const reasoning = Promise.withResolvers<void>(), modelRelease = Promise.withResolvers<void>()
  t.after(() => { searchRelease.resolve(); downloadRelease.resolve(); modelRelease.resolve() })
  const f = await hybridFixture(t, false, async (_input, _operation, bounds) => {
    bounds.onOutput?.({ reasoning: 'Actual live model reasoning after downloading.' })
    reasoning.resolve()
    await modelRelease.promise
    return pass
  })
  t.mock.method(f.session.api, 'photos', async () => { searching.resolve(); await searchRelease.promise; return { items: [galleryPhoto('operation-source')], nextCursor: null } })
  t.mock.method(f.session.media, 'request', async () => { downloading.resolve(); await downloadRelease.promise; return { status: 200, headers: { 'content-type': 'image/png' }, bytes: f.bytes } })
  const id = randomUUID()
  await f.dispatch('sourcing-run-start', { operationId: id, skillId: documentarySkill.id, query: 'operation history', mode: 'unsplash-api', searchMode: 'keyword' })
  await searching.promise
  const activity = async () => runResponse.parse(await f.dispatch('sourcing-run-read', { id })).run.activity!
  assert.partialDeepStrictEqual(await activity(), { phase: 'operating', contentKind: 'operation', operation: 'search-images', operationStatus: 'running', activeRequests: 0 })
  const [search] = sourcingExecutionListSchema.parse(await f.dispatch('sourcing-execution-list', { id, kind: 'operation' })).requests
  assert.ok(search)
  assert.equal(search.kind, 'operation')
  assert.equal(search.operation, 'search-images')
  const searchDetail = sourcingExecutionReadSchema.parse(await f.dispatch('sourcing-execution-read', { id, requestId: search.requestId })).detail
  assert.partialDeepStrictEqual(searchDetail.request, { query: 'operation history', mode: 'keyword' })
  assert.equal(searchDetail.reasoning, '')
  assert.equal(searchDetail.status, 'running')
  searchRelease.resolve()
  await downloading.promise
  assert.partialDeepStrictEqual(await activity(), { phase: 'operating', contentKind: 'operation', operation: 'download-preview', operationStatus: 'running', activeRequests: 0 })
  downloadRelease.resolve()
  await reasoning.promise
  assert.partialDeepStrictEqual(await activity(), { phase: 'reasoning', contentKind: 'reasoning', text: 'Actual live model reasoning after downloading.', activeRequests: 1 })
  modelRelease.resolve()
  await f.settled(id)
  const all = sourcingExecutionListSchema.parse(await f.dispatch('sourcing-execution-list', { id })).requests
  const operations = all.filter(entry => entry.kind === 'operation')
  assert.deepEqual(new Set(operations.map(entry => entry.operation)), new Set(['search-images', 'download-preview', 'load-references']))
  assert.equal(all.filter(entry => entry.kind === 'model').length, 1)
  for (const operation of operations) {
    const detail = sourcingExecutionReadSchema.parse(await f.dispatch('sourcing-execution-read', { id, requestId: operation.requestId })).detail
    assert.equal(detail.status, 'complete')
    assert.ok(detail.completedAt)
    assert.ok(detail.result)
    assert.equal(detail.reasoning, '')
    assert.equal(detail.response, '')
  }
  const completedSearch = sourcingExecutionReadSchema.parse(await f.dispatch('sourcing-execution-read', { id, requestId: search.requestId })).detail
  assert.partialDeepStrictEqual(completedSearch.result, { candidateCount: 1, skippedDuplicateCount: 0 })
  assert.equal(f.vision.calls.length, 1)
})

for (const outcome of ['error', 'cancelled'] as const) test(`sourcing operation ${outcome} is retained without creating a model request`, { timeout: 10000 }, async t => {
  const entered = Promise.withResolvers<void>(), release = Promise.withResolvers<void>()
  t.after(() => release.resolve())
  const f = await hybridFixture(t)
  t.mock.method(f.session.api, 'photos', async (...[_scope, _cursor, _count, bounds]: Parameters<GallerySession['api']['photos']>) => {
    entered.resolve()
    await new Promise<void>(resolve => { bounds.signal?.addEventListener('abort', () => resolve(), { once: true }); release.promise.then(resolve) })
    if (outcome === 'error') throw new MediaError('remote-request-failed', 'searching', false, 'Search failed.', 'Retry the search.')
    bounds.signal?.throwIfAborted()
    return { items: [], nextCursor: null }
  })
  const id = randomUUID()
  await f.dispatch('sourcing-run-start', { operationId: id, skillId: documentarySkill.id, query: 'operation failure', mode: 'unsplash-api', searchMode: 'keyword' })
  await entered.promise
  if (outcome === 'cancelled') await f.dispatch('sourcing-run-stop', { id })
  else { release.resolve(); await f.settled(id) }
  const [request] = sourcingExecutionListSchema.parse(await f.dispatch('sourcing-execution-list', { id })).requests
  assert.ok(request)
  const detail = sourcingExecutionReadSchema.parse(await f.dispatch('sourcing-execution-read', { id, requestId: request.requestId })).detail
  assert.equal(detail.kind, 'operation')
  assert.equal(detail.status, outcome)
  assert.equal(detail.result, undefined)
  assert.equal(detail.issue, outcome === 'cancelled' ? 'cancelled' : 'remote-request-failed')
  assert.equal(f.vision.calls.length, 0)
})


test('sourcing history pages all stored candidates including deleted tasks and keeps archive rows after dedup removal', async t => {
  const f = await hybridFixture(t)
  f.config.limits.pageSize = 1
  let photo = 'archive-first'
  t.mock.method(f.session.api, 'photos', async () => ({ items: [galleryPhoto(photo)], nextCursor: null }))
  const first = await startHistoryRun(f)
  await f.dispatch('sourcing-run-delete', { id: first.id })
  photo = 'archive-second'
  const second = await startHistoryRun(f)
  const list = (args = {}) => f.dispatch('sourcing-history-list', { skillId: documentarySkill.id, ...args }).then(value => sourcingHistoryListSchema.parse(value))
  const page = await list({ limit: 1 })
  assert.equal(page.entries.length, 1)
  assert.ok(page.nextCursor)
  const rest = await list({ limit: 1, cursor: page.nextCursor })
  assert.equal(rest.nextCursor, null)
  const all = [...page.entries, ...rest.entries]
  assert.deepEqual(new Set(all.map(entry => entry.runId)), new Set([first.id, second.id]))
  const deleted = all.find(entry => entry.runId === first.id)!
  assert.equal(deleted.deleted, true)
  assert.equal(deleted.inDedup, true)
  assert.equal(deleted.dedupOutcome, 'passed')
  assert.ok(deleted.candidate.createdAt)
  assert.ok(deleted.candidate.reviewedAt)
  const oldHistory = f.repository.manifest(`sourcing:history:${documentarySkill.id}`)!.state
  const history = z.record(z.string(), z.json()).parse(oldHistory)
  await replaceHistory(f, { ...history, keywordCursors: { fixture: { scopeKey: 'fixture', cursor: 'next', pageSize: 1, updatedAt: new Date().toISOString() } } })
  assert.deepEqual(await f.dispatch('sourcing-history-remove', { ids: [deleted.id, deleted.id] }), { removed: 1 })
  const afterRemoval = (await list({ inDedup: false })).entries
  assert.equal(afterRemoval.length, 1)
  assert.equal(afterRemoval[0]?.id, deleted.id)
  assert.equal(afterRemoval[0]?.candidate.status, 'passed')
  assert.deepEqual(historySnapshot(f).keywordCursors, {})
  assert.equal((await list({ status: 'blocked' })).entries.length, 0)
  await assert.rejects(list({ cursor: `${randomUUID()}:${randomUUID()}` }), { code: 'invalid-input' })
  await assert.rejects(f.tasks.dispatch('sourcing-history-list', {}, { ...f.actor, kind: 'agent', sessionId: 'other' }, f.signal), { code: 'owner-denied' })
  await f.dispatch('sourcing-run-delete', { id: second.id, preserveHistory: false })
  assert.equal(historySnapshot(f).entries.length, 0)
  assert.equal((await list({ limit: 2 })).entries.length, 2)
  photo = 'archive-first'
  assert.equal((await startHistoryRun(f)).candidates.length, 1)
})

test('sourcing history removal and delete without preservation retain sample dedup protection', async t => {
  const f = await hybridFixture(t)
  f.config.limits.pageSize = 1
  t.mock.method(f.session.api, 'photos', async () => ({ items: [galleryPhoto('protected-archive')], nextCursor: null }))
  const run = await startHistoryRun(f)
  const history = z.record(z.string(), z.json()).parse(f.repository.manifest(`sourcing:history:${documentarySkill.id}`)!.state)
  await replaceHistory(f, { ...history, entries: [{ sourceKey: contentDigest('protected-archive'), outcome: 'sample', runId: run.id, updatedAt: new Date().toISOString() }] })
  const listed = sourcingHistoryListSchema.parse(await f.dispatch('sourcing-history-list', {}))
  assert.deepEqual(await f.dispatch('sourcing-history-remove', { ids: [listed.entries[0]!.id] }), { removed: 0 })
  await f.dispatch('sourcing-run-delete', { id: run.id, preserveHistory: false })
  assert.deepEqual(historySnapshot(f).entries.map(entry => entry.outcome), ['sample'])
})

test('sourcing history clear removes only selected deleted candidates and preserves deduplication by default', async t => {
  const f = await hybridFixture(t)
  f.config.limits.pageSize = 2
  let items = [galleryPhoto('clear-first'), galleryPhoto('clear-second')]
  t.mock.method(f.session.api, 'photos', async () => ({ items, nextCursor: null }))
  const deleted = await startHistoryRun(f)
  await f.dispatch('sourcing-run-delete', { id: deleted.id })
  items = [galleryPhoto('clear-retained')]
  const retained = await startHistoryRun(f)
  const before = sourcingHistoryListSchema.parse(await f.dispatch('sourcing-history-list', { limit: 3 }))
  const removed = before.entries.find(entry => entry.runId === deleted.id)!
  const retainedEntry = before.entries.find(entry => entry.runId === retained.id)!
  const history = structuredClone(f.repository.manifest(`sourcing:history:${documentarySkill.id}`)!.state)
  const retainedState = structuredClone(f.repository.manifest(`sourcing:run:${retained.id}`)!.state)
  const reviewed = f.vision.calls[0]!.images[0]!.imageVersionId
  const image = f.domain.authorizedImage(reviewed, f.actor).image

  const result = await f.dispatch('sourcing-history-clear', { ids: [removed.id, removed.id, retainedEntry.id, `${randomUUID()}:${randomUUID()}`] })
  assert.deepEqual(sourcingHistoryClearSchema.parse(result), { cleared: 1, removedDedup: 0 })
  assert.equal(z.object({ candidates: z.array(z.json()) }).parse(f.repository.manifest(`sourcing:run:${deleted.id}`)!.state).candidates.length, 1)
  assert.deepEqual(f.repository.manifest(`sourcing:history:${documentarySkill.id}`)!.state, history)
  assert.deepEqual(f.repository.manifest(`sourcing:run:${retained.id}`)!.state, retainedState)
  assert.deepEqual(f.domain.authorizedImage(reviewed, f.actor).image, image)
  const after = sourcingHistoryListSchema.parse(await f.dispatch('sourcing-history-list', { limit: 3 }))
  assert.equal(after.deletedCount, 1)
  assert.equal(after.entries.some(entry => entry.id === removed.id), false)
  assert.equal(after.entries.length, 2)

  assert.deepEqual(await f.dispatch('sourcing-history-clear', { skillId: documentarySkill.id }), { cleared: 1, removedDedup: 0 })
  assert.equal(f.repository.manifest(`sourcing:run:${deleted.id}`)!.state, null)
  assert.deepEqual(f.repository.manifest(`sourcing:history:${documentarySkill.id}`)!.state, history)
  assert.deepEqual(await f.dispatch('sourcing-history-clear', {}), { cleared: 0, removedDedup: 0 })
  assert.deepEqual(f.repository.manifest(`sourcing:run:${retained.id}`)!.state, retainedState)
})

test('sourcing history counts deleted candidates before filters and clears within the selected Skill', async t => {
  const f = await hybridFixture(t)
  f.config.limits.pageSize = 2
  let items = [galleryPhoto('scope-first'), galleryPhoto('scope-second')]
  t.mock.method(f.session.api, 'photos', async () => ({ items, nextCursor: null }))
  const own = await startHistoryRun(f)
  await f.dispatch('sourcing-run-delete', { id: own.id })
  const otherSkill = skillResponse.parse(await f.dispatch('sourcing-skill-save', { criteria: { ...documentarySkill.criteria, name: 'Other Skill' } })).skill
  items = [galleryPhoto('scope-other')]
  const other = await startHistoryRun(f, { skillId: otherSkill.id })
  await f.dispatch('sourcing-run-delete', { id: other.id })
  const list = (args = {}) => f.dispatch('sourcing-history-list', args).then(value => sourcingHistoryListSchema.parse(value))
  const page = await list({ skillId: documentarySkill.id, limit: 1 })
  assert.equal(page.deletedCount, 2)
  assert.ok(page.nextCursor)
  assert.equal((await list({ skillId: documentarySkill.id, cursor: page.nextCursor, limit: 1 })).deletedCount, 2)
  const filtered = await list({ skillId: documentarySkill.id, status: 'blocked', inDedup: false })
  assert.equal(filtered.entries.length, 0)
  assert.equal(filtered.deletedCount, 2)
  assert.equal((await list()).deletedCount, 3)
  assert.deepEqual(await f.dispatch('sourcing-history-clear', { skillId: otherSkill.id, ids: [page.entries[0]!.id] }), { cleared: 0, removedDedup: 0 })
  assert.deepEqual(await f.dispatch('sourcing-history-clear', { skillId: documentarySkill.id }), { cleared: 2, removedDedup: 0 })
  assert.equal((await list()).deletedCount, 1)
  assert.equal(f.repository.manifest(`sourcing:run:${own.id}`)!.state, null)
  assert.notEqual(f.repository.manifest(`sourcing:run:${other.id}`)!.state, null)
  assert.deepEqual(await f.dispatch('sourcing-history-clear', {}), { cleared: 1, removedDedup: 0 })
  assert.equal((await list()).deletedCount, 0)
})

test('sourcing history clear optionally removes matched dedup keys and cursors while retaining samples and running tasks', async t => {
  const entered = Promise.withResolvers<void>(), release = Promise.withResolvers<void>()
  t.after(() => release.resolve())
  let wait = false
  const f = await hybridFixture(t, false, async () => {
    if (wait) { entered.resolve(); await release.promise }
    return pass
  })
  f.config.limits.pageSize = 3
  const photos = ['clear-sample', 'clear-passed', 'clear-handoff']
  t.mock.method(f.session.api, 'photos', async () => ({ items: photos.map(id => galleryPhoto(id)), nextCursor: null }))
  const first = await startHistoryRun(f)
  const second = await startHistoryRun(f, { allowDuplicates: true })
  await f.dispatch('sourcing-run-delete', { id: first.id })
  await f.dispatch('sourcing-run-delete', { id: second.id })
  const now = new Date().toISOString()
  await replaceHistory(f, { schemaVersion: 1, entries: [
    { sourceKey: contentDigest(photos[0]), outcome: 'sample', updatedAt: now },
    { sourceKey: contentDigest(photos[1]), outcome: 'passed', updatedAt: now },
    { sourceKey: contentDigest(photos[2]), outcome: 'handed-off', updatedAt: now },
    { sourceKey: 'unrelated-key', outcome: 'rejected', updatedAt: now },
  ], keywordCursors: { fixture: { scopeKey: 'fixture', cursor: 'keyword-next', pageSize: 1, updatedAt: now } },
  visualSessions: { fixture: { seedImageId: 'fixture', visualSearchId: 'search', cursor: 'visual-next', pageSize: 1, updatedAt: now } }, nextVisualSeedOffset: 2 })
  const skills = await f.dispatch('sourcing-skills-list', {})
  wait = true
  const file = await local(f.root, 'clear-running.png', await image(80, 120, '#196548')), activeId = randomUUID()
  await f.dispatch('sourcing-run-start', { operationId: activeId, skillId: documentarySkill.id, query: 'retained running task', mode: 'local', files: [file] })
  await entered.promise
  const active = structuredClone(f.repository.manifest(`sourcing:run:${activeId}`)!.state)
  assert.deepEqual(await f.dispatch('sourcing-history-clear', { clearDedup: true }), { cleared: 6, removedDedup: 2 })
  assert.deepEqual(f.repository.manifest(`sourcing:run:${activeId}`)!.state, active)
  assert.equal(runResponse.parse(await f.dispatch('sourcing-run-read', { id: activeId })).run.status, 'running')
  assert.deepEqual(await f.dispatch('sourcing-skills-list', {}), skills)
  const history = historySnapshot(f)
  assert.deepEqual(new Set(history.entries.map(entry => entry.outcome)), new Set(['sample', 'rejected']))
  assert.deepEqual(history.keywordCursors, {})
  assert.deepEqual(history.visualSessions, {})
  assert.equal(z.object({ nextVisualSeedOffset: z.number() }).parse(f.repository.manifest(`sourcing:history:${documentarySkill.id}`)!.state).nextVisualSeedOffset, 0)
  assert.equal(f.repository.manifest(`sourcing:run:${first.id}`)!.state, null)
  assert.equal(f.repository.manifest(`sourcing:run:${second.id}`)!.state, null)
  release.resolve()
  assert.equal((await f.settled(activeId)).candidates.length, 1)
})

test('sourcing history clear validates selection limits, strict fields and owner access before changing storage', async t => {
  const f = await hybridFixture(t)
  t.mock.method(f.session.api, 'photos', async () => ({ items: [galleryPhoto('clear-validation')], nextCursor: null }))
  const run = await startHistoryRun(f)
  await f.dispatch('sourcing-run-delete', { id: run.id })
  const entry = sourcingHistoryListSchema.parse(await f.dispatch('sourcing-history-list', {})).entries[0]!
  const state = structuredClone(f.repository.manifest(`sourcing:run:${run.id}`)!.state)
  assert.deepEqual(sourcingHistoryClearInputSchema.parse({}), { clearDedup: false })
  const invalid: PickDispatch[1][] = [{ ids: [] }, { ids: ['invalid'] }, { skillId: '' }, { clearDedup: 'true' }, { extra: true }]
  for (const args of invalid) await assert.rejects(f.dispatch('sourcing-history-clear', args), z.ZodError)
  f.config.limits.maxCandidates = 1
  await assert.rejects(f.dispatch('sourcing-history-clear', { ids: [entry.id, entry.id] }), conflict)
  await assert.rejects(f.tasks.dispatch('sourcing-history-clear', {}, { ...f.actor, kind: 'agent' }, f.signal), { code: 'owner-denied' })
  assert.deepEqual(f.repository.manifest(`sourcing:run:${run.id}`)!.state, state)
})

test('sourcing execution streams genuine live deltas, coalesces slow readers and reconnects through terminal settlement', { timeout: 10000 }, async t => {
  const entered = Promise.withResolvers<void>(), finish = Promise.withResolvers<void>()
  t.after(() => finish.resolve())
  let emit: VisionBounds['onOutput']
  const f = await fixture(t, { reply: async (_input, _operation, bounds) => {
    emit = bounds.onOutput
    bounds.onOutput?.({ reasoning: 'First real reasoning.' })
    entered.resolve()
    await finish.promise
    bounds.onOutput?.({ content: 'Actual terminal response.' })
    return pass
  } })
  const file = await local(f.root, 'live-follow.png', await image(80, 120, '#516a38')), id = randomUUID()
  await f.dispatch('sourcing-run-start', { operationId: id, skillId: documentarySkill.id, query: 'live follow', mode: 'local', files: [file] })
  await entered.promise
  const request = sourcingExecutionListSchema.parse(await f.dispatch('sourcing-execution-list', { kind: 'model', id })).requests[0]!
  const args = { id, requestId: request.requestId }
  const abort = new AbortController()
  const response = f.tasks.followExecution(args, f.actor, abort.signal)
  assert.match(response.headers.get('content-type')!, /text\/event-stream/u)
  const reader = response.body!.getReader()
  const read = async (source = reader) => {
    const chunk = await source.read()
    assert.equal(chunk.done, false)
    const text = new TextDecoder().decode(chunk.value)
    assert.match(text, /^data: /u)
    return sourcingExecutionStreamFrameSchema.parse(JSON.parse(text.slice(6).trim())).detail
  }
  assert.equal((await read()).reasoning, 'First real reasoning.')
  const revision = f.repository.manifest(`sourcing:request:${request.requestId}`)!.revision
  for (let index = 0; index < 100; index++) emit?.({ reasoning: `${index},` })
  await setImmediate()
  const updated = await read()
  assert.ok(updated.reasoning.endsWith('98,99,'))
  assert.equal(f.repository.manifest(`sourcing:request:${request.requestId}`)!.revision, revision)
  abort.abort()
  assert.equal((await reader.read()).done, true)
  const reconnected = f.tasks.followExecution(args, f.actor, f.signal).body!.getReader()
  assert.equal((await read(reconnected)).reasoning, updated.reasoning)
  finish.resolve()
  await f.settled(id)
  let terminal = await read(reconnected)
  while (terminal.status === 'running') terminal = await read(reconnected)
  assert.equal(terminal.status, 'complete')
  assert.equal(terminal.response, 'Actual terminal response.')
  assert.deepEqual(terminal.result, pass)
  assert.equal((await reconnected.read()).done, true)
  const historical = f.tasks.followExecution(args, f.actor, f.signal).body!.getReader()
  assert.equal((await read(historical)).status, 'complete')
  assert.equal((await historical.read()).done, true)
  assert.throws(() => f.tasks.followExecution({ id: randomUUID(), requestId: request.requestId }, f.actor, f.signal), { code: 'reference-unavailable' })
  assert.throws(() => f.tasks.followExecution(args, { ...f.actor, kind: 'agent' }, f.signal), { code: 'owner-denied' })
})

for (const terminalStatus of ['cancelled', 'error'] as const) test(`sourcing execution stream emits ${terminalStatus} before closing`, { timeout: 10000 }, async t => {
  const entered = Promise.withResolvers<void>(), finish = Promise.withResolvers<void>()
  t.after(() => finish.resolve())
  const f = await fixture(t, { reply: async (_input, _operation, bounds) => {
    bounds.onOutput?.({ content: 'Partial real output.' })
    entered.resolve()
    if (terminalStatus === 'cancelled') await new Promise<void>(resolve => bounds.signal?.addEventListener('abort', () => resolve(), { once: true }))
    else { await finish.promise; throw new MediaError('remote-request-failed', 'reviewing', false, 'Fixture stream failure.', 'Inspect partial output.') }
    return pass
  } })
  const file = await local(f.root, `${terminalStatus}-follow.png`, await image(80, 120, '#619a48')), id = randomUUID()
  await f.dispatch('sourcing-run-start', { operationId: id, skillId: documentarySkill.id, query: terminalStatus, mode: 'local', files: [file] })
  await entered.promise
  const request = sourcingExecutionListSchema.parse(await f.dispatch('sourcing-execution-list', { kind: 'model', id })).requests[0]!
  const response = f.tasks.followExecution({ id, requestId: request.requestId }, f.actor, f.signal)
  const reader = response.body!.getReader()
  await reader.read()
  if (terminalStatus === 'cancelled') await f.dispatch('sourcing-run-stop', { id })
  else { finish.resolve(); await f.settled(id) }
  const terminal = await reader.read()
  const detail = sourcingExecutionStreamFrameSchema.parse(JSON.parse(new TextDecoder().decode(terminal.value).slice(6).trim())).detail
  assert.equal(detail.status, terminalStatus)
  assert.equal(detail.response, 'Partial real output.')
  assert.equal((await reader.read()).done, true)
})


test('sourcing review descriptor retains the complete owner-local prompt snapshot for human scenes and allowed preview watermarks', async t => {
  const expected = z.strictObject({ instructions: z.string() }).parse(JSON.parse(await readFile(new URL('./fixtures/sourcing-review-prompt.expected.json', import.meta.url), 'utf8')))
  const f = await fixture(t)
  const file = await local(f.root, 'prompt-source.png', await image(80, 120, '#517a38')), id = randomUUID()
  await f.dispatch('sourcing-run-start', { operationId: id, skillId: documentarySkill.id, query: 'prompt snapshot', mode: 'local', files: [file] })
  await f.settled(id)
  const actual = f.vision.describeRequest(f.vision.calls[0]!, 'sourcing-review')
  assert.deepEqual({ instructions: actual.instructions }, expected)
  for (const instruction of [
    'When the supplied criteria center on warm human life',
    'crushed black backlit silhouettes with unreadable human detail',
    'cold empty glass-and-metal interiors with tiny peripheral people',
    'harsh illuminated maps or signs dominating a casual night snapshot',
    'obvious gadget, VR or commercial stock staging',
    'Preserve readable back and side views, quiet solitude, modern minimalist portraits and naturally warm moments',
    'Reject two adults kissing',
    'Reject cluttered commercial counter, bar, kitchen, or workstation back-view snapshots',
    'do not require smiling or golden light',
    'Apply these warm-life exclusions only when the supplied criteria call for that aesthetic, not to other custom styles',
  ]) assert.ok(actual.instructions.includes(instruction), instruction)
})

test('built-in sample reads reuse one fetched image and never cache a failed fetch', async () => {
  const bytes = await image(40, 50, '#1d5130'), imageId = builtinSourcingSkills[0]!.samples[0]!.imageId
  let requests = 0, failNext = false
  const store = new BuiltinSourcingSampleStore({ async request() {
    requests++
    if (failNext) { failNext = false; return { status: 503, bytes: Buffer.alloc(0), headers: {} } }
    return { status: 200, bytes, headers: { 'content-type': 'image/jpeg' } }
  } })
  const bounds = { maxBytes: 100_000, timeoutMs: 1000, maxRedirects: 0 }
  const [first, concurrent] = await Promise.all([store.read(imageId, bounds), store.read(imageId, bounds)])
  assert.equal(requests, 1)
  assert.equal(first.digest, concurrent.digest)
  assert.deepEqual(await store.read(imageId, bounds), first)
  assert.equal(requests, 1)
  assert.equal(first.storageRef, builtinSourcingSample(imageId)!.sourceUrl)
  failNext = true
  await assert.rejects(store.read(imageId, bounds, 'thumbnail'), { code: 'reference-unavailable' })
  assert.equal(requests, 2)
  // A rejected read is evicted, so the retry performs real work instead of replaying the failure.
  assert.equal((await store.read(imageId, bounds, 'thumbnail')).digest, first.digest)
  assert.equal(requests, 3)
  await assert.rejects(store.read(imageId, { ...bounds, maxBytes: 1 }), { code: 'reference-unavailable' })
  await assert.rejects(store.read('builtin-sample:missing', bounds), { code: 'reference-unavailable' })
})

test('sourcing review forwards the frozen token ceiling and temperature as request controls', async t => {
  const f = await fixture(t), file = await local(f.root, 'controls.png', await image(80, 120, '#2f5f3a')), id = randomUUID()
  f.config.limits.visionTemperature = 0.25
  f.config.limits.maxVisionOutputTokens = 1234
  await f.dispatch('sourcing-run-start', { operationId: id, skillId: documentarySkill.id, query: 'controls', mode: 'local', files: [file] })
  await f.settled(id)
  assert.deepEqual(f.vision.calls[0]?.requestControls, { maxTokens: 1234, temperature: 0.25 })
})

test('sourcing review keeps registered model budgets by omitting request controls when the route owns its defaults', async t => {
  const f = await fixture(t), file = await local(f.root, 'model-defaults.png', await image(80, 120, '#2f5f3a')), id = randomUUID()
  f.config.vision.useModelDefaults = true
  f.config.limits.visionTemperature = 0.25
  f.config.limits.maxVisionOutputTokens = 1234
  await f.dispatch('sourcing-run-start', { operationId: id, skillId: documentarySkill.id, query: 'model defaults', mode: 'local', files: [file] })
  await f.settled(id)
  // A reasoning model spends the output budget on thinking first; a frozen plugin ceiling starves its answer.
  assert.equal(f.vision.calls[0]?.requestControls, undefined)
})

test('crop handoff downloads and reviews distinct originals concurrently in the requested order', async t => {
  const session = isolatedSession(), items = ['one', 'two', 'three'].map(id => ({ ...galleryPhoto(id), referenceUrl: `https://images.unsplash.com/preview-${id}`, originalUrl: `https://images.unsplash.com/original-${id}` }))
  const colors = new Map([['one', '#a04a2a'], ['two', '#2a5aa0'], ['three', '#4a8a3a']])
  const preview = await image(60, 90, '#224b55')
  t.mock.method(session.api, 'photos', async () => ({ items, nextCursor: null }))
  t.mock.method(session.media, 'request', async (url: string) => {
    const item = items.find(candidate => candidate.referenceUrl === url || candidate.originalUrl === url)
    assert.ok(item)
    return { status: 200, bytes: item.referenceUrl === url ? preview : await image(120, 180, colors.get(item.id)!), headers: { 'content-type': 'image/png' } }
  })
  let activeOriginals = 0, peakOriginals = 0
  const overlap = Promise.withResolvers<void>()
  t.after(() => overlap.resolve())
  const f = await fixture(t, { unsplash: session, reply: async (input, _operation) => {
    if (input.images[0]?.role !== 'original') return pass
    activeOriginals++; peakOriginals = Math.max(peakOriginals, activeOriginals)
    if (activeOriginals >= 2) overlap.resolve()
    await overlap.promise
    activeOriginals--
    return pass
  } })
  f.config.limits.sourcingPreviewConcurrency = 3
  const id = randomUUID()
  await f.dispatch('sourcing-run-start', { operationId: id, skillId: documentarySkill.id, query: 'concurrent handoff', mode: 'unsplash-api' })
  const run = await f.settled(id)
  const selected = run.candidates.map(candidate => candidate.id)
  assert.equal(selected.length, 3)
  await f.dispatch('sourcing-handoff-crop', { id, operationId: randomUUID(), name: 'Concurrent batch', candidateIds: [...selected].reverse() })
  assert.ok(peakOriginals >= 2, 'Independent originals must overlap instead of reviewing one at a time')
  const saved = z.object({ candidates: z.array(z.object({ id: z.string(), imageId: z.string() })) }).parse(f.repository.manifest(`sourcing:run:${id}`)?.state)
  const ordered = [...selected].sort().map(candidateId => saved.candidates.find(candidate => candidate.id === candidateId)!.imageId)
  assert.equal(new Set(ordered).size, 3)
  assert.deepEqual(f.cropCalls[0]?.imageIds, ordered)
})

test('surplus keyword photos feed later batches and visual fallback without another search request', async t => {
  const f = await hybridFixture(t), id = randomUUID()
  f.config.limits.pageSize = 4
  const listing = t.mock.method(f.session.api, 'photos', async (scope: GalleryPhotoScope) => {
    assert.equal(scope.kind, 'search')
    return { items: ['keyword-1', 'keyword-2', 'keyword-3', 'keyword-4', 'keyword-5', 'keyword-6'].map(id => galleryPhoto(id)), nextCursor: null }
  })
  t.mock.method(f.session.api, 'createVisualSearch', async () => { throw new MediaError('source-protocol-error', 'gallery', true, 'Unavailable.', 'Retry.') })
  await f.dispatch('sourcing-run-start', { operationId: id, skillId: 'warm-human-life', query: 'buffered keywords', mode: 'unsplash-api', searchMode: 'keyword' })
  const first = await f.settled(id)
  assert.deepEqual(candidatePhotoIds(first), ['keyword-1', 'keyword-2', 'keyword-3', 'keyword-4'])
  assert.equal(first.hasMore, true)
  assert.equal(listing.mock.callCount(), 1)
  assert.deepEqual(z.object({ keywordBuffer: z.array(z.object({ id: z.string() })) }).parse(savedRetrieval(f, id).searchState).keywordBuffer.map(photo => photo.id), ['keyword-5', 'keyword-6'])
  await f.dispatch('sourcing-run-more', { id })
  const second = await f.settled(id)
  assert.deepEqual(candidatePhotoIds(second).slice(4), ['keyword-5', 'keyword-6'])
  assert.equal(listing.mock.callCount(), 1)
  assert.equal(second.hasMore, false)

  // A hybrid run whose visual source fails drains the same buffer even after the keyword page exhausted its cursor.
  const hybrid = await hybridFixture(t), hybridId = randomUUID()
  hybrid.config.limits.pageSize = 4
  const hybridListing = t.mock.method(hybrid.session.api, 'photos', async (scope: GalleryPhotoScope) => {
    assert.equal(scope.kind, 'search')
    return { items: ['keyword-a', 'keyword-b', 'keyword-c', 'keyword-d', 'keyword-e', 'keyword-f'].map(id => galleryPhoto(id)), nextCursor: null }
  })
  t.mock.method(hybrid.session.api, 'createVisualSearch', async () => { throw new MediaError('source-protocol-error', 'gallery', true, 'Unavailable.', 'Retry.') })
  await hybrid.dispatch('sourcing-run-start', { operationId: hybridId, skillId: 'warm-human-life', query: 'fallback buffer', mode: 'unsplash-api' })
  const fallback = await hybrid.settled(hybridId)
  assert.equal(fallback.status, 'complete')
  assert.equal(fallback.retrievalNotice, 'visual-fallback-keyword')
  assert.deepEqual(candidatePhotoIds(fallback), ['keyword-a', 'keyword-b', 'keyword-c', 'keyword-d'])
  assert.equal(hybridListing.mock.callCount(), 1)
})

function sourcingAgent(f: SourcingFixture): DomainActor {
  return { kind: 'agent', id: 'sourcing-session', sessionId: 'sourcing-session', profileId: f.actor.profileId }
}

async function approvedSourcing(f: SourcingFixture, kind: AgentOperationKind, planId: string, inspect: () => { summary: Json; snapshotDigest: string } | Promise<{ summary: Json; snapshotDigest: string }>, execute: (receipt: HumanApprovalReceipt) => Promise<Json>) {
  const actor = sourcingAgent(f), operations = new CuratorAgentOperations({ profileId: actor.profileId, planTtlMs: 60_000, signal: f.signal })
  const snapshot = await inspect()
  const plan = operations.createPlan({ planId, actor, mode: 'curator', kind, args: {}, ...snapshot, approvalReason: 'Approve this exact sourcing operation.', displayReason: { en: 'Approve this exact sourcing operation.', zh: '批准这项确切的选图操作。' } })
  const id = brandString<SessionId>(actor.sessionId!)
  // Business execution only consumes the real plan issuer's identity checks, not other Agent methods.
  const agent = { id, session: { id } } as Agent
  try {
    return await operations.applyPlan({ actor, mode: 'curator', planId: plan.planId, agent, callId: brandString<ToolCallId>(randomUUID()), toolName: 'apply_plan', signal: f.signal,
      approval: { request: async () => 'allowed-once' }, verifySnapshot: async () => (await inspect()).snapshotDigest, execute: ({ receipt }) => execute(receipt) })
  } finally { operations.dispose() }
}

const agentRunResponse = z.object({ run: z.object({ id: z.string(), status: z.string(), candidateCount: z.number() }), candidates: z.array(z.object({ id: z.string(), status: z.string() })).optional(), nextCursor: z.string().nullable().optional() })

test('agent sourcing pages contain bounded summaries and retain the human-only dispatch restriction', async t => {
  const f = await fixture(t), actor = sourcingAgent(f)
  const files = [await local(f.root, 'agent-page-a.png', await image(40, 60, '#315677')), await local(f.root, 'agent-page-b.png', await image(40, 60, '#315688'))]
  const id = randomUUID()
  await f.dispatch('sourcing-run-start', { operationId: id, skillId: documentarySkill.id, query: 'page fixture', mode: 'local', files })
  await f.settled(id)
  const page = agentRunResponse.parse(f.tasks.listRunsForAgent({ id, limit: 1 }, actor))
  assert.equal(page.candidates?.length, 1)
  assert.ok(page.nextCursor)
  const next = agentRunResponse.parse(f.tasks.listRunsForAgent({ id, cursor: page.nextCursor, limit: 1 }, actor))
  assert.equal(next.candidates?.length, 1)
  assert.equal(next.nextCursor, null)
  assert.notEqual(next.candidates?.[0]?.id, page.candidates?.[0]?.id)
  const skills = z.object({ skills: z.array(z.object({ id: z.string() })), nextCursor: z.string().nullable() }).parse(f.tasks.listSkillsForAgent({ limit: 1 }, actor))
  assert.equal(skills.skills.length, 1)
  assert.ok(skills.nextCursor)
  for (const value of [f.tasks.listSkillsForAgent({}, actor), f.tasks.listRunsForAgent({ id }, actor), f.tasks.listHistoryForAgent({ skillId: documentarySkill.id, limit: 1 }, actor)]) {
    assert.doesNotMatch(JSON.stringify(value), /thumbnailUrl|previewUrl|reviewImage|frozenConfig|storageRef|requestDigest|\/api\/visual-curator/)
  }
  const history = z.object({ entries: z.array(z.object({ candidateId: z.string() })), nextCursor: z.string().nullable() }).parse(f.tasks.listHistoryForAgent({ skillId: documentarySkill.id, status: 'passed', inDedup: false, limit: 1 }, actor))
  assert.equal(history.entries.length, 1)
  assert.ok(history.nextCursor)
  assert.equal(z.object({ entries: z.array(z.unknown()) }).parse(f.tasks.listHistoryForAgent({ skillId: documentarySkill.id, status: 'passed', inDedup: false, cursor: history.nextCursor, limit: 1 }, actor)).entries.length, 1)
  const { sessionId: _sessionId, ...withoutSession } = actor
  for (const denied of [f.actor, withoutSession, { ...actor, profileId: 'foreign' }, { ...actor, id: 'another-agent' }]) {
    assert.throws(() => f.tasks.listSkillsForAgent({}, denied), { code: 'owner-denied' })
    await assert.rejects(f.tasks.startOnlineForAgent({}, denied, f.signal), { code: 'owner-denied' })
  }
  await assert.rejects(f.tasks.dispatch('sourcing-runs-list', {}, actor, f.signal), { code: 'owner-denied' })
  assert.throws(() => f.tasks.followExecution({ id, requestId: 'request' }, actor, f.signal), { code: 'owner-denied' })
  assert.throws(() => f.tasks.listRunsForAgent({ id, limit: f.config.limits.maxCandidates + 1 }, actor), conflict)
  assert.throws(() => f.tasks.listRunsForAgent({ id, cursor: 'missing' }, actor), { code: 'invalid-input' })
})

test('agent online sourcing imports profile previews and supports more, related and a distinct related run', async t => {
  const session = isolatedSession(), bytes = await image(50, 80, '#315777')
  let calls = 0
  t.mock.method(session.api, 'photos', async () => ({ items: [galleryPhoto(`agent-online-${++calls}`)], nextCursor: calls === 1 ? 'next' : null }))
  t.mock.method(session.media, 'request', async () => ({ status: 200, headers: { 'content-type': 'image/png' }, bytes }))
  const f = await fixture(t, { unsplash: session }), actor = sourcingAgent(f), id = randomUUID()
  await f.tasks.startOnlineForAgent({ operationId: id, skillId: documentarySkill.id, query: 'online fixture', searchMode: 'keyword' }, actor, f.signal)
  let run = await f.settled(id)
  assert.equal(run.status, 'complete')
  const first = run.candidates[0]!
  const manifest = z.object({ candidates: z.array(z.object({ imageId: z.string() })) }).parse(f.repository.manifest(`sourcing:run:${id}`)?.state)
  const saved = f.domain.authorizedImage(manifest.candidates[0]!.imageId, actor)
  assert.deepEqual(saved.asset.access, { kind: 'profile-library' })
  assert.equal(saved.asset.exportPermission, 'references-only')
  assert.equal(saved.asset.exportConfirmedBy, undefined)
  await f.tasks.moreForAgent({ kind: 'more', id }, actor, f.signal)
  run = await f.settled(id)
  assert.equal(run.candidates.length, 2)
  await f.tasks.moreForAgent({ kind: 'related', id, candidateId: first.id }, actor, f.signal)
  run = await f.settled(id)
  assert.equal(run.candidates.length, 3)
  const relatedId = randomUUID()
  await f.tasks.moreForAgent({ kind: 'new-related', id, candidateId: first.id, operationId: relatedId }, actor, f.signal)
  const related = await f.settled(relatedId)
  assert.equal(related.relatedSource?.runId, id)
  assert.equal(related.candidates.length, 1)
  assert.equal(f.cropCalls.length, 0)
  assert.equal(agentRunResponse.parse(await f.tasks.stopForAgent({ id }, actor, f.signal)).run.status, 'complete')
  await assert.rejects(f.tasks.startOnlineForAgent({ operationId: randomUUID(), skillId: documentarySkill.id, query: 'bad local', mode: 'local', files: [] }, actor, f.signal))
})

test('approved agent local sourcing preserves the human grant through the background import worker', async t => {
  const f = await fixture(t), actor = sourcingAgent(f), id = randomUUID()
  const file = await local(f.root, 'approved-agent-local.png', await image(48, 72, '#316777'))
  const args = { operationId: id, skillId: documentarySkill.id, query: 'approved local fixture', mode: 'local', files: [file] }
  let confirmation: HumanApprovalReceipt['confirmedBy'] | undefined
  const inspection = await f.tasks.inspectLocalStartPlan(args, actor)
  assert.equal(f.repository.manifests('sourcing:run:').length, 0)
  assert.equal(f.repository.list('asset').length, 0)
  assert.doesNotMatch(JSON.stringify(inspection.summary), /storageRef|realpath|mtimeMs/)
  await approvedSourcing(f, 'sourcing-local-start', id, () => f.tasks.inspectLocalStartPlan(args, actor), async receipt => {
    confirmation = receipt.confirmedBy
    return await f.tasks.startLocalApproved(args, actor, receipt, f.signal)
  })
  const run = await f.settled(id)
  assert.equal(run.candidates[0]?.status, 'passed')
  const state = z.object({ candidates: z.array(z.object({ imageId: z.string() })) }).parse(f.repository.manifest(`sourcing:run:${id}`)?.state)
  const saved = f.domain.authorizedImage(state.candidates[0]!.imageId, actor)
  assert.deepEqual(saved.asset.access, { kind: 'profile-library' })
  assert.equal(saved.asset.exportPermission, 'bytes-allowed')
  assert.deepEqual(saved.asset.exportConfirmedBy, confirmation)
  assert.equal(actor.kind, 'agent')
})

test('agent local approval rejects files changed between the formal snapshot check and queued execution', async t => {
  const f = await fixture(t), actor = sourcingAgent(f), id = randomUUID()
  const file = await local(f.root, 'changed-local.png', await image(48, 72, '#316777'))
  const args = { operationId: id, skillId: documentarySkill.id, query: 'changed local fixture', mode: 'local', files: [file] }
  const original = await f.tasks.inspectLocalStartPlan(args, actor)
  await assert.rejects(approvedSourcing(f, 'sourcing-local-start', id, () => f.tasks.inspectLocalStartPlan(args, actor), async receipt => {
    await writeFile(file.path, await image(49, 73, '#a97766'))
    assert.notEqual((await f.tasks.inspectLocalStartPlan(args, actor)).snapshotDigest, original.snapshotDigest)
    return await f.tasks.startLocalApproved(args, actor, receipt, f.signal)
  }), { code: 'AGENT_PLAN_CHANGED' })
  assert.equal(f.repository.manifests('sourcing:run:').length, 0)
  assert.equal(f.repository.list('asset').length, 0)
})

test('agent unclear acceptance requires feasible adaptation and unchanged queued candidate facts', async t => {
  const session = isolatedSession(), waiting = Promise.withResolvers<void>(), release = Promise.withResolvers<void>()
  const vision = new FixtureVision(() => ({ ...pass, style: uncertain }))
  let holdVision = false
  const f = await fixture(t, { unsplash: session, vision: async () => { if (holdVision) { waiting.resolve(); await release.promise }; return vision } }), actor = sourcingAgent(f)
  const file = await local(f.root, 'unclear-agent.png', await image(48, 72, '#316777')), id = randomUUID()
  await f.dispatch('sourcing-run-start', { operationId: id, skillId: documentarySkill.id, query: 'unclear fixture', mode: 'local', files: [file] })
  const run = await f.settled(id), candidateId = run.candidates[0]!.id, args = { id, candidateId }
  holdVision = true
  const blockedStart = f.tasks.startOnlineForAgent({ operationId: randomUUID(), skillId: documentarySkill.id, query: 'blocked admission', searchMode: 'keyword' }, actor, f.signal)
  try {
    await Promise.race([waiting.promise, blockedStart.then(() => assert.fail('The queue blocker must reach its vision barrier'))])
    const humanUpdate = f.dispatch('sourcing-candidate-decide', args)
    try {
      await assert.rejects(approvedSourcing(f, 'sourcing-accept-unclear', randomUUID(), () => f.tasks.inspectAcceptUnclearPlan(args, actor), async receipt => {
        const queued = f.tasks.acceptUnclearApproved(args, actor, receipt, f.signal)
        release.resolve()
        return await queued
      }), { code: 'AGENT_PLAN_CHANGED' })
    } finally { release.resolve(); await humanUpdate }
  } finally { release.resolve(); await blockedStart }
  assert.equal((await f.settled(id)).candidates[0]?.styleAccepted, true)
  const incomplete = { ...pass, style: uncertain, adaptation: undefined }
  const state = z.record(z.string(), z.json()).parse(f.repository.manifest(`sourcing:run:${id}`)?.state)
  const candidates = z.array(z.record(z.string(), z.json())).parse(state.candidates)
  candidates[0]!.review = toJson(incomplete)
  await f.repository.commit({ aggregateId: `sourcing:run:${id}`, expectedRevision: f.repository.manifest(`sourcing:run:${id}`)!.revision, operationId: randomUUID(), request: {}, records: [], state: { ...state, candidates } })
  assert.throws(() => f.tasks.inspectAcceptUnclearPlan(args, actor), conflict)
})

test('agent approved handoff reviews exact originals, passes the receipt to crop and reuses the durable handoff', async t => {
  const session = isolatedSession(), preview = await image(48, 72, '#315777'), original = await image(96, 144, '#784433'), photo = galleryPhoto('agent-original')
  t.mock.method(session.api, 'photos', async () => ({ items: [photo], nextCursor: null }))
  t.mock.method(session.media, 'request', async (url: string) => ({ status: 200, headers: { 'content-type': 'image/png' }, bytes: url === photo.originalUrl ? original : preview }))
  let approvedCalls = 0, confirmedBy: HumanApprovalReceipt['confirmedBy'] | undefined
  const f = await fixture(t, { unsplash: session, async cropApproved(input, actor, receipt) {
    approvedCalls++
    assert.equal(input.operationId, receipt.planId)
    assert.equal(actor.kind, 'agent')
    confirmedBy = receipt.confirmedBy
    return { runId: 'approved-agent-crop' }
  } }), actor = sourcingAgent(f), id = randomUUID()
  await f.tasks.startOnlineForAgent({ operationId: id, skillId: documentarySkill.id, query: 'handoff fixture', searchMode: 'keyword' }, actor, f.signal)
  const run = await f.settled(id), operationId = randomUUID(), args = { id, operationId, name: 'Approved batch', candidateIds: [run.candidates[0]!.id] }
  const result = await approvedSourcing(f, 'sourcing-handoff-crop', operationId, () => f.tasks.inspectHandoffPlan(args, actor), async receipt => {
    const value = await f.tasks.handoffCropApproved(args, actor, receipt, f.signal)
    assert.deepEqual(await f.tasks.handoffCropApproved(args, actor, receipt, f.signal), value)
    return value
  })
  assert.equal(z.object({ runId: z.string() }).parse(result).runId, 'approved-agent-crop')
  assert.equal(approvedCalls, 1)
  assert.equal(f.cropCalls.length, 0)
  const originals = f.repository.list('asset').filter(asset => asset.exportPermission === 'bytes-allowed')
  assert.equal(originals.length, 1)
  assert.deepEqual(originals[0]!.access, { kind: 'profile-library' })
  assert.deepEqual(originals[0]!.exportConfirmedBy, confirmedBy)
  assert.equal((await f.settled(id)).candidates[0]?.reviewStage, 'original')
  assert.equal(f.vision.calls.filter(call => call.images[0]?.role === 'original').length, 1)
})

/** @param id Photo identity. @param preview Distinct preview URL. @param original Distinct original URL. @returns One online candidate with per-photo media routes. */
function streamingPhoto(id: string) {
  return { ...galleryPhoto(id), thumbnailUrl: `https://images.unsplash.com/thumb-${id}`,
    referenceUrl: `https://images.unsplash.com/preview-${id}`, originalUrl: `https://images.unsplash.com/original-${id}` }
}

/** @param source Response bytes. @param matches Buffers that answer an originals route. @param preview Fallback preview bytes. @returns A bounded media response. */
function mediaReply(source: string, matches: ReadonlyMap<string, Buffer>, preview: Buffer) {
  const key = [...matches.keys()].find(candidate => source.endsWith(`original-${candidate}`))
  return { status: 200, bytes: key ? matches.get(key)! : preview, headers: { 'content-type': 'image/png' } }
}

test('online auto-crop streams every confirmed original into one linked crop batch', { timeout: 20_000 }, async t => {
  const session = isolatedSession(), preview = await image(60, 90, '#224b55')
  const originals = new Map([['stream-1', await image(120, 180, '#a04a2a')], ['stream-2', await image(120, 180, '#2a5aa0')]])
  const photos = [...originals.keys()].map(id => streamingPhoto(id))
  t.mock.method(session.api, 'photos', async () => ({ items: photos, nextCursor: null }))
  t.mock.method(session.media, 'request', async (url: string) => mediaReply(url, originals, preview))
  const f = await fixture(t, { unsplash: session })
  await addSampleGroups(f, [{ role: 'positive', grade: 'S', prefix: 'anchor', count: 1 }])
  const id = randomUUID()
  await f.dispatch('sourcing-run-start', { operationId: id, skillId: documentarySkill.id, query: 'streaming batch', mode: 'unsplash-api', searchMode: 'keyword', autoCrop: true })
  const run = await f.settled(id)
  assert.equal(run.status, 'complete')
  assert.equal(run.autoCrop, true)
  // The first confirmed original owns the batch identity; later ones append to it.
  assert.equal(run.autoCropRunId, 'streaming-crop-batch')
  assert.equal(run.candidates.length, 2)
  for (const candidate of run.candidates) assert.partialDeepStrictEqual(candidate, { status: 'passed', reviewStage: 'original', cropStage: 'queued-crop' })
  assert.equal(f.streamingStarts.length, 1)
  const start = f.streamingStarts[0]!
  assert.equal(start.streamingSourcingRunId, id)
  assert.equal(start.imageIds.length, 1)
  assert.equal(start.streamingExpectedCount, undefined)
  assert.deepEqual(start.sourcingNotes?.[start.imageIds[0]!], ready)
  assert.equal(f.streamingAppends.length, 1)
  assert.equal(f.streamingAppends[0]!.runId, 'streaming-crop-batch')
  assert.deepEqual(f.streamingAppends[0]!.sourcingNote, ready)
  assert.ok(f.streamingCloses.includes('streaming-crop-batch'))
  assert.deepEqual(f.cropCalls, [])
  // Stage 2 reuses the anchors loaded for preview review instead of reloading them per original.
  const operations = sourcingExecutionListSchema.parse(await f.dispatch('sourcing-execution-list', { id })).requests.filter(entry => entry.kind === 'operation')
  assert.equal(operations.filter(entry => entry.operation === 'load-references').length, 1)
  const reviews = f.vision.calls.filter(call => ['preview', 'original'].includes(call.images[0]!.role))
  assert.equal(reviews.length, 4)
  for (const call of reviews) {
    assert.equal(call.images.length, 2)
    assert.equal(call.images[1]!.role, 'skill-positive')
  }
})

test('a native original review re-encodes an oversized lossless source to full-resolution JPEG without changing its recorded source identity', { timeout: 20_000 }, async t => {
  const session = isolatedSession(), preview = await image(60, 90, '#224b55'), original = await noisyImage(320)
  assert.ok(original.byteLength > 200_000)
  const photo = streamingPhoto('oversized'), attachmentLimit = 150_000
  t.mock.method(session.api, 'photos', async () => ({ items: [photo], nextCursor: null }))
  t.mock.method(session.media, 'request', async (url: string) => ({ status: 200, bytes: url === photo.originalUrl ? original : preview, headers: { 'content-type': 'image/png' } }))
  const saved: SaveImageAttachment[] = [], stored = new Map<string, { ref: ImageAttachmentRef; data: Uint8Array }>(), dispatched: GenerateOptions[] = []
  const nativeConfig = resolveConfig({ vision: { backend: 'native', provider: 'fixture', model: 'registered' }, limits: { maxReferenceBytes: 50_000, maxVisionRequestBytes: 100_000 } })
  const native = new NativeVisionProvider(nativeConfig, {
    llm: { async prepareCall(proposed) {
      return { config: proposed, retryPolicy: resolveRetryPolicy({ mode: 'normal', maxRetries: 0 }, 'fixture.native.retry'), adapterDefaults: {}, inputModalities: ['image'],
        async *stream(options) {
          dispatched.push(options)
          const text = JSON.stringify(pass)
          yield { type: 'text-delta', index: 0, text }
          yield { type: 'block-end', index: 0, block: { type: 'text', text } }
          yield { type: 'finish', reason: { kind: 'stop' } }
        },
      }
    } },
    attachments: {
      imageLimits: { maxImageBytes: attachmentLimit, maxImagesPerMessage: 20, maxMessageImageBytes: 500_000, maxImagePixels: 64_000_000, maxImageDimension: 65_535, mediaTypes: ['image/png', 'image/jpeg', 'image/webp', 'image/gif'] },
      async saveImages(inputs) {
        saved.push(...inputs)
        return inputs.map(input => {
          if (input.data.byteLength > attachmentLimit) assert.fail('A review image exceeded the attachment byte limit')
          const attachmentId = brandString<AttachmentId>(createHash('sha256').update(input.data).digest('hex'))
          const ref: ImageAttachmentRef = { attachmentId, mediaType: input.mediaType, bytes: input.data.byteLength, width: 320, height: 320 }
          stored.set(attachmentId, { ref, data: input.data })
          return ref
        })
      },
      async readImage(ref) { const value = stored.get(ref.attachmentId); assert.ok(value); return value },
    },
    media: { async request() { assert.fail('Only the isolated gallery session downloads sourcing media') } },
  })
  const visioned = await fixture(t, { unsplash: session, vision: async () => native })
  Object.assign(visioned.config.limits, { maxReferenceBytes: 50_000, maxVisionRequestBytes: 100_000 })
  const id = randomUUID()
  await visioned.dispatch('sourcing-run-start', { operationId: id, skillId: documentarySkill.id, query: 'oversized original', mode: 'unsplash-api', searchMode: 'keyword', autoCrop: true })
  const run = await visioned.settled(id)
  assert.equal(run.status, 'complete')
  assert.partialDeepStrictEqual(run.candidates[0], { status: 'passed', reviewStage: 'original', cropStage: 'queued-crop' })
  // The lossless original exceeds both configured review byte budgets; only its encoding changes.
  assert.ok(original.byteLength > attachmentLimit)
  const reencoded = saved.filter(entry => entry.mediaType === 'image/jpeg')
  assert.equal(reencoded.length, 1)
  const jpeg = reencoded[0]!
  assert.ok(jpeg.data.byteLength <= attachmentLimit)
  const geometry = await sharp(Buffer.from(jpeg.data)).metadata()
  assert.equal(geometry.width, 320)
  assert.equal(geometry.height, 320)
  const savedOriginal = visioned.domain.authorizedImage(visioned.streamingStarts[0]!.imageIds[0]!, visioned.actor).image
  const [summary] = sourcingExecutionListSchema.parse(await visioned.dispatch('sourcing-execution-list', { kind: 'model', id })).requests
  assert.ok(summary)
  const detail = sourcingExecutionReadSchema.parse(await visioned.dispatch('sourcing-execution-read', { id, requestId: summary.requestId })).detail
  const images = z.array(z.object({ imageVersionId: z.string(), sourceDigest: z.string(), byteDigest: z.string() })).parse(z.record(z.string(), z.json()).parse(detail.metadata).images)
  assert.equal(images.length, 1)
  assert.equal(images[0]!.imageVersionId, savedOriginal.id)
  // The saved source keeps its lossless identity, so the review is still bound to the exact stored original.
  assert.equal(images[0]!.sourceDigest, savedOriginal.blob.digest)
  assert.equal(images[0]!.byteDigest, createHash('sha256').update(jpeg.data).digest('hex'))
  assert.notEqual(images[0]!.byteDigest, images[0]!.sourceDigest)
  assert.equal(dispatched.length, 2)
})

test('local auto-crop reuses the exact original review and streams it once', async t => {
  const f = await fixture(t), id = randomUUID()
  const file = await local(f.root, 'streaming-local.png', await image(80, 120, '#2f5f3a'))
  await f.dispatch('sourcing-run-start', { operationId: id, skillId: documentarySkill.id, query: 'local streaming', mode: 'local', files: [file], autoCrop: true })
  const run = await f.settled(id)
  assert.equal(run.status, 'complete')
  // Local candidates are reviewed on their exact bytes, so Stage 2 must not review them again.
  assert.equal(f.vision.calls.length, 1)
  assert.equal(f.vision.calls[0]!.images[0]!.role, 'original')
  assert.equal(f.streamingStarts.length, 1)
  assert.equal(f.streamingStarts[0]!.streamingSourcingRunId, id)
  assert.equal(f.streamingStarts[0]!.imageIds.length, 1)
  assert.deepEqual(f.streamingStarts[0]!.sourcingNotes?.[f.streamingStarts[0]!.imageIds[0]!], ready)
  assert.deepEqual(f.streamingAppends, [])
  assert.partialDeepStrictEqual(run.candidates[0], { status: 'passed', reviewStage: 'original', cropStage: 'queued-crop' })
  assert.equal(run.autoCropRunId, 'streaming-crop-batch')
  assert.ok(f.streamingCloses.includes('streaming-crop-batch'))
})

test('a failed original review isolates its candidate and the target backfills from the next page', { timeout: 20_000 }, async t => {
  const session = isolatedSession(), preview = await image(60, 90, '#224b55')
  const originals = new Map([['backfill-1', await image(120, 180, '#a04a2a')], ['backfill-2', await image(120, 180, '#2a5aa0')], ['backfill-3', await image(120, 180, '#4a8a3a')]])
  const photos = [...originals.keys()].map(id => streamingPhoto(id))
  const pages = [{ items: photos.slice(0, 2), nextCursor: 'page-2' }, { items: photos.slice(2), nextCursor: null }]
  let page = 0
  const listing = t.mock.method(session.api, 'photos', async () => pages[Math.min(page++, pages.length - 1)]!)
  t.mock.method(session.media, 'request', async (url: string) => mediaReply(url, originals, preview))
  const failedPixels = (await pixels(originals.get('backfill-1')!)).data
  const f = await fixture(t, { unsplash: session, reply: async input => input.images[0]?.role === 'original' && (await pixels(input.images[0].bytes)).data.equals(failedPixels) ? blocked : pass })
  f.config.limits.pageSize = 2
  const id = randomUUID()
  await f.dispatch('sourcing-run-start', { operationId: id, skillId: documentarySkill.id, query: 'backfill target', mode: 'unsplash-api', searchMode: 'keyword', autoCrop: true, targetPassedCount: 2 })
  const run = await f.settled(id)
  assert.equal(run.status, 'complete')
  assert.equal(listing.mock.callCount(), 2)
  const byPhoto = new Map(run.candidates.map(candidate => [candidate.photoUrl?.split('/').at(-1), candidate]))
  assert.equal(byPhoto.size, 3)
  // The original's own review decides admission; its preview status never leaks into the batch.
  assert.partialDeepStrictEqual(byPhoto.get('backfill-1'), { status: 'blocked', reviewStage: 'original' })
  assert.equal(byPhoto.get('backfill-1')?.cropStage, undefined)
  for (const photoId of ['backfill-2', 'backfill-3']) assert.partialDeepStrictEqual(byPhoto.get(photoId), { status: 'passed', reviewStage: 'original', cropStage: 'queued-crop' })
  assert.equal(f.streamingStarts.length, 1)
  assert.equal(f.streamingAppends.length, 1)
  const summary = z.object({ run: z.object({ confirmedPassedCount: z.number() }) }).parse(f.tasks.listRunsForAgent({ id }, sourcingAgent(f)))
  assert.equal(summary.run.confirmedPassedCount, 2)
})

test('a style acceptance after settlement admits the original it confirms into a new batch', { timeout: 20_000 }, async t => {
  const session = isolatedSession(), preview = await image(60, 90, '#224b55'), original = await image(120, 180, '#a04a2a')
  const photo = streamingPhoto('unclear-settled')
  t.mock.method(session.api, 'photos', async () => ({ items: [photo], nextCursor: null }))
  t.mock.method(session.media, 'request', async (url: string) => ({ status: 200, bytes: url === photo.originalUrl ? original : preview, headers: { 'content-type': 'image/png' } }))
  const f = await fixture(t, { unsplash: session, reply: () => ({ ...pass, style: uncertain }) })
  const id = randomUUID()
  await f.dispatch('sourcing-run-start', { operationId: id, skillId: documentarySkill.id, query: 'unclear settled', mode: 'unsplash-api', searchMode: 'keyword', autoCrop: true })
  const settledRun = await f.settled(id)
  assert.equal(settledRun.status, 'complete')
  assert.equal(f.streamingStarts.length, 0)
  assert.equal(settledRun.autoCropRunId, undefined)
  const candidate = settledRun.candidates[0]!
  assert.equal(candidate.status, 'needs-review')
  await f.dispatch('sourcing-candidate-decide', { id, candidateId: candidate.id })
  for (const deadline = performance.now() + 10_000; f.tasks.busy && performance.now() < deadline;) await setImmediate()
  assert.equal(f.tasks.busy, false)
  const after = await f.settled(id)
  assert.partialDeepStrictEqual(after.candidates[0], { status: 'passed', styleAccepted: true, reviewStage: 'original', cropStage: 'queued-crop' })
  assert.equal(after.autoCropRunId, 'streaming-crop-batch')
  assert.equal(f.streamingStarts.length, 1)
  // The post-settlement promotion created the batch, so it must also close its intake.
  assert.ok(f.streamingCloses.includes('streaming-crop-batch'))
})

test('a live style acceptance joins the same streaming batch before the search settles', { timeout: 20_000 }, async t => {
  const session = isolatedSession(), held = Promise.withResolvers<void>(), release = Promise.withResolvers<void>()
  t.after(() => release.resolve())
  const previews = new Map([['live-1', await image(60, 90, '#224b55')], ['live-2', await image(60, 90, '#a04a2a')], ['live-3', await image(60, 90, '#2a5aa0')]])
  const originals = new Map([['live-1', await image(120, 180, '#4a8a3a')], ['live-2', await image(120, 180, '#c0a060')], ['live-3', await image(120, 180, '#60a0c0')]])
  const photos = [...previews.keys()].map(id => streamingPhoto(id))
  t.mock.method(session.api, 'photos', async () => ({ items: photos, nextCursor: null }))
  t.mock.method(session.media, 'request', async (url: string) => {
    const preview = [...previews.keys()].find(key => url.endsWith(`preview-${key}`))
    return preview ? { status: 200, bytes: previews.get(preview)!, headers: { 'content-type': 'image/png' } } : mediaReply(url, originals, previews.get('live-1')!)
  })
  const unclear = { ...pass, style: uncertain } satisfies SourcingReview
  const live3Preview = (await pixels(previews.get('live-3')!)).data
  const live2Preview = (await pixels(previews.get('live-2')!)).data
  const live2Original = (await pixels(originals.get('live-2')!)).data
  const f = await fixture(t, { unsplash: session, reply: async input => {
    const data = (await pixels(input.images[0]?.bytes)).data
    if (data.equals(live3Preview)) { held.resolve(); await release.promise }
    if (data.equals(live2Preview) || data.equals(live2Original)) return unclear
    return pass
  } })
  f.config.limits.sourcingPreviewConcurrency = 1
  const id = randomUUID()
  await f.dispatch('sourcing-run-start', { operationId: id, skillId: documentarySkill.id, query: 'unclear live', mode: 'unsplash-api', searchMode: 'keyword', autoCrop: true })
  await held.promise
  const pending = runResponse.parse(await f.dispatch('sourcing-run-read', { id })).run
  assert.equal(pending.status, 'running')
  const unclearCandidate = pending.candidates.find(candidate => candidate.photoUrl?.endsWith('live-2'))
  assert.ok(unclearCandidate)
  assert.equal(unclearCandidate.status, 'needs-review')
  // Accepting while its worker still owns the mutable run appends to the batch that is already open.
  await f.dispatch('sourcing-candidate-decide', { id, candidateId: unclearCandidate.id })
  release.resolve()
  const run = await f.settled(id)
  assert.equal(run.status, 'complete')
  const accepted = run.candidates.find(candidate => candidate.photoUrl?.endsWith('live-2'))
  assert.partialDeepStrictEqual(accepted, { status: 'passed', styleAccepted: true, reviewStage: 'original', cropStage: 'queued-crop' })
  assert.equal(f.streamingStarts.length, 1)
  assert.ok(f.streamingAppends.length >= 1)
  assert.ok(f.streamingCloses.includes('streaming-crop-batch'))
})

test('restart reconciliation closes the streaming intake of an orphaned running run', async t => {
  const f = await fixture(t), id = randomUUID()
  const file = await local(f.root, 'reconcile-local.png', await image(80, 120, '#2f5f3a'))
  await f.dispatch('sourcing-run-start', { operationId: id, skillId: documentarySkill.id, query: 'reconcile intake', mode: 'local', files: [file], autoCrop: true })
  await f.settled(id)
  const aggregateId = `sourcing:run:${id}`, manifest = f.repository.manifest(aggregateId)
  assert.ok(manifest)
  const state = z.record(z.string(), z.json()).parse(manifest.state)
  await f.repository.commit({ aggregateId, expectedRevision: manifest.revision, operationId: randomUUID(), request: {}, records: [],
    state: { ...state, status: 'running', autoCropRunId: 'orphaned-crop-batch' } })
  f.streamingCloses.length = 0
  await f.tasks.reconcile()
  assert.deepEqual(f.streamingCloses, ['orphaned-crop-batch'])
  assert.equal(runResponse.parse(await f.dispatch('sourcing-run-read', { id })).run.status, 'stopped')
})

test('sourcing reviews take the shared scheduler at their own stage and report a rate limit', { timeout: 20_000 }, async t => {
  const real = createSubagentScheduler({ maxConcurrent: () => 4, baseBackoffMs: () => 20, maxBackoffMs: () => 100 })
  t.after(() => real.dispose())
  const acquires: { priority: string; scopeId?: string }[] = []
  let rateLimits = 0, successes = 0
  const scheduler: SubagentScheduler = {
    ...real,
    acquire: async options => {
      acquires.push({ priority: options.priority, ...(options.scopeId === undefined ? {} : { scopeId: options.scopeId }) })
      return await real.acquire(options)
    },
    reportRateLimit: retryAfterMs => { rateLimits++; real.reportRateLimit(retryAfterMs) },
    reportSuccess: () => { successes++; real.reportSuccess() },
  }
  const session = isolatedSession(), preview = await image(60, 90, '#224b55'), original = await image(120, 180, '#a04a2a')
  const photo = streamingPhoto('rate-limited')
  t.mock.method(session.api, 'photos', async () => ({ items: [photo], nextCursor: null }))
  t.mock.method(session.media, 'request', async (url: string) => ({ status: 200, bytes: url === photo.originalUrl ? original : preview, headers: { 'content-type': 'image/png' } }))
  const f = await fixture(t, { unsplash: session, scheduler, reply: input => {
    if (input.images[0]?.role !== 'original') return pass
    throw Object.assign(new Error('Too Many Requests'), { status: 429 })
  } })
  const id = randomUUID()
  await f.dispatch('sourcing-run-start', { operationId: id, skillId: documentarySkill.id, query: 'rate limited', mode: 'unsplash-api', searchMode: 'keyword', autoCrop: true })
  const run = await f.settled(id)
  assert.deepEqual(acquires, [{ priority: 'screening', scopeId: id }, { priority: 'analysis', scopeId: id }])
  assert.ok(successes >= 1)
  assert.ok(rateLimits >= 1)
  assert.equal(real.stats().effectiveLimit, 2)
  // A failed promotion stays on its candidate and never waits for an admission that did not happen.
  assert.partialDeepStrictEqual(run.candidates[0], { reviewStage: 'preview', cropStage: 'promotion-failed' })
  assert.ok(run.autoCropIssue)
})

test('auto-crop original download retries retryable idle timeouts with tightened bounds and preserves byte budget', async t => {
  const session = isolatedSession(), preview = await image(60, 90, '#2a4d5c'), original = await image(120, 180, '#c87d4b')
  const photo = streamingPhoto('retry-original')
  t.mock.method(session.api, 'photos', async () => ({ items: [photo], nextCursor: null }))
  let originalAttempts = 0
  const observedOriginalBounds: { timeoutMs: number; idleTimeoutMs?: number }[] = []
  t.mock.method(session.media, 'request', async (url: string, request: HttpRequest) => {
    if (url === photo.referenceUrl) return { status: 200, bytes: preview, headers: { 'content-type': 'image/png' } }
    assert.equal(url, photo.originalUrl)
    originalAttempts++
    observedOriginalBounds.push({ timeoutMs: request.timeoutMs, ...(request.idleTimeoutMs === undefined ? {} : { idleTimeoutMs: request.idleTimeoutMs }) })
    if (originalAttempts < 3) throw new MediaError('remote-idle-timeout', 'network', true, 'The original transfer stopped receiving data.', 'Retry.')
    return { status: 200, bytes: original, headers: { 'content-type': 'image/png' } }
  })
  const f = await fixture(t, { unsplash: session })
  const current = resolveCurrentConfig({})
  assert.equal(current.limits.sourcingDeadlineMs, 1_800_000)
  assert.equal(current.limits.sourcingPromotionConcurrency, 3)
  assert.equal(current.limits.sourcingOriginalDownloadAttempts, 3)
  f.config.limits.originalDownloadTimeoutMs = 300_000
  f.config.limits.originalDownloadIdleTimeoutMs = 60_000
  f.config.limits.sourcingOriginalDownloadAttempts = 3
  f.config.limits.sourcingOriginalDownloadRetryDelayMs = 0
  const id = randomUUID()
  await f.dispatch('sourcing-run-start', { operationId: id, skillId: documentarySkill.id, query: 'retry original', mode: 'unsplash-api', searchMode: 'keyword', autoCrop: true })
  const run = await f.settled(id)
  assert.equal(run.status, 'complete')
  assert.equal(originalAttempts, 3)
  assert.deepEqual(observedOriginalBounds, [
    { timeoutMs: 120_000, idleTimeoutMs: 30_000 },
    { timeoutMs: 120_000, idleTimeoutMs: 30_000 },
    { timeoutMs: 120_000, idleTimeoutMs: 30_000 },
  ])
  assert.partialDeepStrictEqual(run.candidates[0], { status: 'passed', reviewStage: 'original', cropStage: 'queued-crop' })
  assert.equal(f.streamingStarts.length, 1)
})

test('sourcing run honors sourcingDeadlineMs over short deadlineMs and settles stuck original-reviewing stages on abort', async t => {
  const session = isolatedSession(), preview = await image(60, 90, '#305842'), original = await image(120, 180, '#b5844e')
  const photo = streamingPhoto('deadline-settle')
  const originalReviewStarted = Promise.withResolvers<void>()
  t.mock.method(session.api, 'photos', async () => ({ items: [photo], nextCursor: null }))
  t.mock.method(session.media, 'request', async (url: string) => ({ status: 200, bytes: url === photo.originalUrl ? original : preview, headers: { 'content-type': 'image/png' } }))
  const f = await fixture(t, { unsplash: session, reply: async (input, _operation, bounds) => {
    if (input.images[0]?.role === 'original') {
      originalReviewStarted.resolve()
      await new Promise<never>((_resolve, reject) => bounds.signal?.addEventListener('abort', () => reject(bounds.signal?.reason), { once: true }))
    }
    return pass
  } })
  // Short global deadlineMs must not cut off sourcing when sourcingDeadlineMs is set higher.
  f.config.limits.deadlineMs = 15
  f.config.limits.sourcingDeadlineMs = 250
  const startedAt = performance.now()
  const id = randomUUID()
  await f.dispatch('sourcing-run-start', { operationId: id, skillId: documentarySkill.id, query: 'deadline settle', mode: 'unsplash-api', searchMode: 'keyword', autoCrop: true })
  await originalReviewStarted.promise
  const run = await f.settled(id)
  assert.ok(performance.now() - startedAt >= 100, 'sourcing should outlive deadlineMs and honor sourcingDeadlineMs')
  assert.equal(run.status, 'stopped')
  assert.equal(run.issue, 'sourcing-deadline-exceeded')
  assert.partialDeepStrictEqual(run.candidates[0], { status: 'passed', reviewStage: 'preview', cropStage: 'promotion-failed', cropIssue: 'cancelled' })
})

test('stopping a sourcing run mid-promotion clears in-progress cropStage to promotion-failed with cancelled issue', async t => {
  const session = isolatedSession(), preview = await image(60, 90, '#3a4b6c'), original = await image(120, 180, '#9c6844')
  const photo = streamingPhoto('stop-mid-promotion')
  const originalReviewStarted = Promise.withResolvers<void>()
  t.mock.method(session.api, 'photos', async () => ({ items: [photo], nextCursor: null }))
  t.mock.method(session.media, 'request', async (url: string) => ({ status: 200, bytes: url === photo.originalUrl ? original : preview, headers: { 'content-type': 'image/png' } }))
  const f = await fixture(t, { unsplash: session, reply: async (input, _operation, bounds) => {
    if (input.images[0]?.role === 'original') {
      originalReviewStarted.resolve()
      await new Promise<never>((_resolve, reject) => bounds.signal?.addEventListener('abort', () => reject(bounds.signal?.reason), { once: true }))
    }
    return pass
  } })
  const id = randomUUID()
  await f.dispatch('sourcing-run-start', { operationId: id, skillId: documentarySkill.id, query: 'stop mid promotion', mode: 'unsplash-api', searchMode: 'keyword', autoCrop: true })
  await originalReviewStarted.promise
  const stopped = runResponse.parse(await f.dispatch('sourcing-run-stop', { id })).run
  assert.equal(stopped.status, 'stopped')
  assert.equal(stopped.issue, undefined)
  assert.partialDeepStrictEqual(stopped.candidates[0], { status: 'passed', reviewStage: 'preview', cropStage: 'promotion-failed', cropIssue: 'cancelled' })
})

test('auto-crop promoter downloads up to configured sourcingPromotionConcurrency originals in parallel', async t => {
  const session = isolatedSession()
  const ids = ['conc-1', 'conc-2', 'conc-3']
  const previews = new Map(await Promise.all(ids.map(async id => [id, await image(60, 90, '#2a4d5c')] as const)))
  const originals = new Map(await Promise.all(ids.map(async id => [id, await image(120, 180, '#b57b45')] as const)))
  const photos = ids.map(id => streamingPhoto(id))
  t.mock.method(session.api, 'photos', async () => ({ items: photos, nextCursor: null }))
  let inFlight = 0, peak = 0
  const allThreeActive = Promise.withResolvers<void>()
  t.mock.method(session.media, 'request', async (url: string) => {
    const previewId = ids.find(id => url === `https://images.unsplash.com/preview-${id}`)
    if (previewId) return { status: 200, bytes: previews.get(previewId)!, headers: { 'content-type': 'image/png' } }
    const originalId = ids.find(id => url === `https://images.unsplash.com/original-${id}`)
    assert.ok(originalId)
    inFlight++
    peak = Math.max(peak, inFlight)
    if (inFlight >= 3) allThreeActive.resolve()
    try {
      await allThreeActive.promise
      return { status: 200, bytes: originals.get(originalId)!, headers: { 'content-type': 'image/png' } }
    } finally { inFlight-- }
  })
  const f = await fixture(t, { unsplash: session })
  f.config.limits.sourcingPreviewConcurrency = 4
  f.config.limits.sourcingPromotionConcurrency = 3
  const id = randomUUID()
  await f.dispatch('sourcing-run-start', { operationId: id, skillId: documentarySkill.id, query: 'promoter concurrency', mode: 'unsplash-api', searchMode: 'keyword', autoCrop: true })
  const run = await f.settled(id)
  assert.equal(run.status, 'complete')
  assert.equal(peak, 3)
  for (const candidate of run.candidates) assert.partialDeepStrictEqual(candidate, { status: 'passed', reviewStage: 'original', cropStage: 'queued-crop' })
})

test('extractSourcingClarityCrops locks onto the focal plane at 100% scale and flags low-resolution originals', async () => {
  const width = 1400, height = 1800
  // Build a smooth background with a crisp high-contrast checkerboard subject patch in the upper-right quadrant.
  const raw = Buffer.alloc(width * height * 3, 180)
  for (let y = 320; y < 760; y++) {
    for (let x = 760; x < 1180; x++) {
      const val = (((x >> 2) + (y >> 2)) & 1) === 0 ? 30 : 235
      const offset = (y * width + x) * 3
      raw[offset] = val; raw[offset + 1] = val; raw[offset + 2] = val
    }
  }
  const sharpOriginal = await sharp(raw, { raw: { width, height, channels: 3 } }).jpeg({ quality: 92 }).toBuffer()
  const extracted = await extractSourcingClarityCrops(sharpOriginal, { cropSize: 512, minShortSide: 1200 })
  assert.equal(extracted.originalWidth, width)
  assert.equal(extracted.originalHeight, height)
  assert.equal(extracted.belowRecommendedResolution, false)
  assert.equal(extracted.crops.length, 2)
  assert.equal(extracted.crops[0]!.label, 'primary-focus')
  assert.equal(extracted.crops[0]!.width, 512)
  assert.equal(extracted.crops[0]!.height, 512)
  assert.ok(extracted.crops[0]!.denoisedGradientMean > 40, `Expected primary focus crop to capture sharp pattern, got ${extracted.crops[0]!.denoisedGradientMean}`)
  // Primary focus crop must overlap the sharp upper-right subject region rather than the smooth bottom-left background.
  assert.ok(extracted.crops[0]!.pixelRect.x + extracted.crops[0]!.width > 760)
  assert.ok(extracted.crops[0]!.pixelRect.y < 760)

  const lowResOriginal = await sharp({ create: { width: 800, height: 1000, channels: 3, background: '#556677' } }).jpeg().toBuffer()
  const lowRes = await extractSourcingClarityCrops(lowResOriginal, { cropSize: 512, minShortSide: 1200 })
  assert.equal(lowRes.belowRecommendedResolution, true)
  assert.equal(lowRes.cropSource, 'gradient-fallback')
  assert.ok(lowRes.crops.length >= 1)

  // Real low-resolution originals smaller than cropSize (>= 256px) already fit 1:1 in one frame, so crops are empty while belowRecommendedResolution stays true.
  const subCropLowRes = await sharp({ create: { width: 384, height: 480, channels: 3, background: '#445566' } }).jpeg().toBuffer()
  const subCrop = await extractSourcingClarityCrops(subCropLowRes, { cropSize: 512, minShortSide: 1200 })
  assert.equal(subCrop.belowRecommendedResolution, true)
  assert.equal(subCrop.crops.length, 0)

  // Subject-anchored mode locks onto an upper-frame small subject even when bottom terrain has extreme contrast, and flags tiny raw subject pixels.
  const terrainW = 1600, terrainH = 2400
  const terrainRaw = Buffer.alloc(terrainW * terrainH * 3, 200)
  // High-contrast noisy rocks across the bottom 25% of the frame.
  for (let y = 1800; y < terrainH; y++) {
    for (let x = 0; x < terrainW; x++) {
      const val = (((x >> 1) + (y >> 1)) & 1) === 0 ? 15 : 245
      const offset = (y * terrainW + x) * 3
      terrainRaw[offset] = val; terrainRaw[offset + 1] = val; terrainRaw[offset + 2] = val
    }
  }
  // Small dark subject high in the sky (300x260 px).
  for (let y = 300; y < 560; y++) {
    for (let x = 680; x < 980; x++) {
      const offset = (y * terrainW + x) * 3
      terrainRaw[offset] = 160; terrainRaw[offset + 1] = 40; terrainRaw[offset + 2] = 35
    }
  }
  const skyOriginal = await sharp(terrainRaw, { raw: { width: terrainW, height: terrainH, channels: 3 } }).jpeg({ quality: 92 }).toBuffer()
  const anchored = await extractSourcingClarityCrops(skyOriginal, {
    cropSize: 512,
    minShortSide: 1200,
    focalBox: { x: 680 / terrainW, y: 300 / terrainH, width: 300 / terrainW, height: 260 / terrainH },
  })
  assert.equal(anchored.cropSource, 'subject-anchored')
  assert.equal(anchored.subjectResolution?.tooSmallForDetail, true)
  assert.equal(anchored.crops.length, 1, 'Small subject fitting in one 1:1 crop should not add an unrelated background terrain crop')
  assert.ok(anchored.crops[0]!.pixelRect.y <= 300 && anchored.crops[0]!.pixelRect.y + 512 >= 560, 'Anchored crop must frame the upper-sky subject rather than bottom rocks')
})

test('original clarity check anchors crops using preview focalBox and enforces low-resolution failure', async t => {
  const session = isolatedSession()
  const previewBytes = await image(120, 160, '#305070')
  const originalBytes = await sharp({ create: { width: 640, height: 800, channels: 3, background: '#4a6b8c' } }).jpeg({ quality: 90 }).toBuffer()
  const photo = streamingPhoto('anchored-low-res')
  t.mock.method(session.api, 'photos', async () => ({ items: [photo], nextCursor: null }))
  t.mock.method(session.media, 'request', async (url: string) => ({
    status: 200,
    bytes: url === photo.originalUrl ? originalBytes : previewBytes,
    headers: { 'content-type': url === photo.originalUrl ? 'image/jpeg' : 'image/png' },
  }))
  const focalBox = { x: 0.35, y: 0.15, width: 0.3, height: 0.25 }
  let seenClarityInspection: Record<string, unknown> | undefined
  const f = await fixture(t, {
    unsplash: session,
    reply(input) {
      if (input.images[0]?.role === 'original') {
        seenClarityInspection = (input.usage as { clarityInspection?: Record<string, unknown> } | undefined)?.clarityInspection
        // Simulate a lenient model attempting to pass an original below minShortSide.
        return {
          ...pass,
          clarity: { decision: 'pass', evidence: '模型误判为清晰。' },
        }
      }
      return { ...pass, adaptation: { ...ready, focalBox } }
    },
  })
  f.config.limits.sourcingClarityCropSize = 256
  f.config.limits.sourcingClarityMinShortSide = 1200
  const id = randomUUID()
  await f.dispatch('sourcing-run-start', { operationId: id, skillId: documentarySkill.id, query: 'anchored clarity', mode: 'unsplash-api', searchMode: 'keyword', autoCrop: true })
  const settledRun = await f.settled(id)
  const candidate = settledRun.candidates[0]!
  assert.equal(seenClarityInspection?.cropSource, 'subject-anchored')
  assert.equal(seenClarityInspection?.belowRecommendedResolution, true)
  assert.equal((seenClarityInspection?.subjectResolution as { tooSmallForDetail?: boolean } | undefined)?.tooSmallForDetail, true)
  assert.equal(candidate.status, 'low-clarity')
  assert.equal(candidate.review?.clarity?.decision, 'fail')
  assert.equal(candidate.review?.clarity?.issue, 'low-resolution')
  assert.deepEqual(candidate.review?.adaptation?.focalBox, focalBox)
  assert.equal(f.streamingStarts.length, 0)
})

test('low-clarity originals stay out of auto-crop batches until manually overridden via accept-clarity', async t => {
  const session = isolatedSession()
  const previewBytes = await image(120, 160, '#3a556a')
  // Large enough (> 256px) so 100% clarity crops are extracted at original stage.
  const originalBytes = await sharp({ create: { width: 640, height: 800, channels: 3, background: '#7c6b5a' } }).jpeg({ quality: 88 }).toBuffer()
  const photo = streamingPhoto('soft-portrait')
  let originalDownloads = 0, originalReviews = 0
  t.mock.method(session.api, 'photos', async () => ({ items: [photo], nextCursor: null }))
  t.mock.method(session.media, 'request', async (url: string) => {
    if (url === photo.originalUrl) {
      originalDownloads++
      return { status: 200, bytes: originalBytes, headers: { 'content-type': 'image/jpeg' } }
    }
    return { status: 200, bytes: previewBytes, headers: { 'content-type': 'image/png' } }
  })
  const f = await fixture(t, {
    unsplash: session,
    reply(input) {
      const isOriginal = input.images[0]?.role === 'original'
      if (isOriginal) {
        originalReviews++
        assert.ok(input.images.some(img => img.role === 'clarity-crop-1'), 'Original review should include 100% clarity crops')
        return {
          ...pass,
          clarity: { decision: 'fail', issue: 'out-of-focus', evidence: '100%放大后主体眼部与衣物纹理明显失焦。' },
        }
      }
      return pass
    },
  })
  f.config.limits.sourcingClarityCropSize = 256
  const id = randomUUID()
  await f.dispatch('sourcing-run-start', { operationId: id, skillId: documentarySkill.id, query: 'soft focus test', mode: 'unsplash-api', searchMode: 'keyword', autoCrop: true })
  const settledRun = await f.settled(id)
  assert.equal(settledRun.status, 'complete')
  const candidate = settledRun.candidates[0]!
  assert.equal(candidate.status, 'low-clarity')
  assert.equal(candidate.reviewStage, 'original')
  assert.equal(candidate.cropStage, undefined)
  assert.equal(candidate.review?.clarity?.decision, 'fail')
  assert.equal(candidate.review?.clarity?.issue, 'out-of-focus')
  assert.ok(candidate.clarityCrops && candidate.clarityCrops.length >= 1)
  assert.equal(f.streamingStarts.length, 0)
  assert.equal(originalDownloads, 1)
  assert.equal(originalReviews, 1)

  // Manual override promotes the already-confirmed original straight into the crop batch without re-downloading or re-reviewing.
  const decided = runResponse.parse(await f.dispatch('sourcing-candidate-decide', { id, candidateId: candidate.id, decision: 'accept-clarity' })).run
  assert.equal(decided.candidates[0]?.status, 'passed')
  assert.equal(decided.candidates[0]?.clarityAccepted, true)
  const deadline = performance.now() + 3000
  while (f.streamingStarts.length === 0 && performance.now() < deadline) await setImmediate()
  assert.equal(f.streamingStarts.length, 1)
  assert.equal(originalDownloads, 1)
  assert.equal(originalReviews, 1)
})

test('visual-search candidates receive their matched seed sample as the first positive style reference', async t => {
  const template = builtinSourcingSkills.find(skill => skill.id === 'warm-human-life')!
  const skyCoatSeed = template.samples.find(sample => sample.name.includes('697562'))!
  assert.ok(skyCoatSeed)
  const bytes = await image(60, 90, '#2a4d69')
  const builtinSamples = new BuiltinSourcingSampleStore({
    async request() {
      return { status: 200, bytes, headers: { 'content-type': 'image/png' } }
    },
  })
  const session = isolatedSession()
  t.mock.method(session.api, 'createVisualSearch', async () => 'vs-sky-coat')
  t.mock.method(session.api, 'photos', async () => ({ items: [galleryPhoto('sky-match')], nextCursor: null }))
  t.mock.method(session.media, 'request', async () => ({ status: 200, bytes, headers: { 'content-type': 'image/png' } }))
  const f = await fixture(t, { unsplash: session, builtinSamples })
  f.config.limits.sourcingReviewReferenceSamples = 4
  const id = randomUUID()
  await f.dispatch('sourcing-run-start', {
    operationId: id,
    skillId: template.id,
    query: 'urban minimalist sky portrait',
    mode: 'unsplash-api',
    searchMode: 'visual',
    seedImageId: skyCoatSeed.imageId,
  })
  const settledRun = await f.settled(id)
  assert.equal(settledRun.candidates[0]?.status, 'passed')
  const firstCall = f.vision.calls[0]!
  assert.equal(firstCall.images[1]?.role, 'skill-positive')
  assert.equal(firstCall.images[1]?.imageVersionId, skyCoatSeed.imageId)
  // Run-level references should also span diverse S-grade clusters (not just the first 4 domestic samples).
  const savedRefs = z.object({ loaded: z.array(z.string()) }).parse(f.repository.manifest(`sourcing:references:${id}`)?.state)
  const urbanStreetSample = template.samples.find(sample => sample.name.includes('城市街巷手提皮包行走的男士'))!
  assert.ok(savedRefs.loaded.includes(urbanStreetSample.imageId), 'Default 4-anchor selection should include urban editorial S-grade anchor')
})

test('sourcing run aborts immediately with storage-limit-exceeded when media storage quota is full', async t => {
  const session = isolatedSession()
  const photos = Array.from({ length: 6 }, (_, index) => galleryPhoto(`full-${index}`))
  let pagesFetched = 0
  t.mock.method(session.api, 'photos', async () => {
    pagesFetched++
    return { items: photos, nextCursor: 'next-page' }
  })
  const previewBytes = await image(80, 120, '#3a5d7c')
  t.mock.method(session.media, 'request', async () => ({ status: 200, bytes: previewBytes, headers: { 'content-type': 'image/png' } }))
  const f = await fixture(t, { unsplash: session })
  // Make the media storage limit smaller than a single preview blob so the very first write fails with media budget-exhausted.
  f.files.limits.maxStorageBytes = 10
  const id = randomUUID()
  await f.dispatch('sourcing-run-start', {
    operationId: id,
    skillId: documentarySkill.id,
    query: 'storage full stop',
    mode: 'unsplash-api',
    searchMode: 'keyword',
    targetPassedCount: 10,
  })
  const settledRun = await f.settled(id)
  assert.equal(settledRun.status, 'error')
  assert.equal(settledRun.issue, 'storage-limit-exceeded')
  assert.equal(pagesFetched, 1, 'Storage exhaustion must stop paging immediately')
  assert.ok(settledRun.candidates.some(candidate => candidate.issue === 'storage-limit-exceeded'))
  assert.ok(settledRun.candidates.every(candidate => candidate.status !== 'pending'))
})

test('preview clarity is stripped before status evaluation and passing original clarity drops stray issue codes', async t => {
  const session = isolatedSession()
  const previewBytes = await image(60, 90, '#2a4d69')
  const originalBytes = await sharp({ create: { width: 640, height: 800, channels: 3, background: '#3a6b8c' } }).jpeg({ quality: 88 }).toBuffer()
  const photo = streamingPhoto('preview-clarity-strip')
  t.mock.method(session.api, 'photos', async () => ({ items: [photo], nextCursor: null }))
  t.mock.method(session.media, 'request', async (url: string) => ({
    status: 200,
    bytes: url === photo.originalUrl ? originalBytes : previewBytes,
    headers: { 'content-type': url === photo.originalUrl ? 'image/jpeg' : 'image/png' },
  }))
  const f = await fixture(t, {
    unsplash: session,
    reply: input => {
      const stage = input.images[0]?.role
      if (stage === 'preview') {
        return {
          ...pass,
          clarity: { decision: 'unclear', evidence: '预览阶段未提供100%原始像素裁切，暂无法核验。' },
        }
      }
      return {
        ...pass,
        clarity: { decision: 'pass', issue: 'soft-detail', evidence: '100%原图裁片纹理清晰，主体合焦。' },
      }
    },
  })
  f.config.limits.sourcingClarityMinShortSide = 600
  f.config.limits.sourcingClarityCropSize = 256
  const id = randomUUID()
  await f.dispatch('sourcing-run-start', {
    operationId: id,
    skillId: documentarySkill.id,
    query: 'preview clarity strip',
    mode: 'unsplash-api',
    searchMode: 'keyword',
    autoCrop: true,
  })
  const settledRun = await f.settled(id)
  const candidate = settledRun.candidates[0]!
  assert.equal(candidate.status, 'passed')
  assert.equal(candidate.reviewStage, 'original')
  assert.equal(candidate.cropStage, 'queued-crop')
  assert.deepEqual(candidate.review?.clarity, { decision: 'pass', evidence: '100%原图裁片纹理清晰，主体合焦。' })
  assert.equal(f.streamingStarts.length, 1)
})

test('sports-human-moments balances cross-sport default query and keeps snow/ice S-grade anchors bounded', () => {
  const sports = builtinSourcingSkills.find(skill => skill.id === 'sports-human-moments')!
  assert.ok(sports)
  assert.doesNotMatch(sports.criteria.queries[0]!, /snow|ski|ice/i)
  assert.ok(sports.criteria.queries.includes('skateboarding trick skatepark ollie action'))
  const sGrade = sports.samples.filter(sample => sample.grade === 'S')
  assert.equal(sGrade.length, 16)
  const snowIceAll = sports.samples.filter(sample => /雪|冰/.test(sample.name))
  assert.ok(snowIceAll.length / sports.samples.length <= 0.15, `Expected <= 15% snow/ice overall, got ${snowIceAll.length}/${sports.samples.length}`)
  for (let i = 0; i < sports.samples.length; i++) {
    const window = [sports.samples[i]!, sports.samples[(i + 1) % sports.samples.length]!, sports.samples[(i + 2) % sports.samples.length]!]
    assert.ok(window.filter(sample => /雪|冰/.test(sample.name)).length <= 1, `Snow/ice clustered at offset ${i}`)
  }
  assert.ok(!sports.samples.some(sample => /滑翔伞|拖伞|翼装|围圈相拥|抬板留影|背负双板远眺|木桩小憩|秋林结伴徒步/.test(sample.name)))
  assert.ok(!sports.criteria.queries.some(query => /paragliding/i.test(query)))
  assert.ok(sports.criteria.markdown.includes('按人物本体（头到脚）衡量'))
})

test('sourcing-skills-list rotates nextQueries across online runs, preserves cursor on search failure, and resets on history reset', async t => {
  const session = isolatedSession()
  const previewBytes = await image(60, 90, '#2a4d69')
  let failSearch = false
  t.mock.method(session.api, 'photos', async () => {
    if (failSearch) throw new MediaError('source-request-timeout', 'gallery', true, 'Timed out.', 'Retry.')
    return { items: [galleryPhoto(`rot-${randomUUID().slice(0, 6)}`)], nextCursor: null }
  })
  t.mock.method(session.media, 'request', async () => ({ status: 200, bytes: previewBytes, headers: { 'content-type': 'image/png' } }))
  const f = await fixture(t, { unsplash: session })
  const saved = z.object({ skill: z.object({ id: z.string(), criteria: z.object({ queries: z.array(z.string()) }) }) }).parse(
    await f.dispatch('sourcing-skill-save', {
      criteria: { ...documentarySkill.criteria, name: 'Rotation Skill', queries: ['alpha sport', 'beta sport', 'gamma sport'] },
    }),
  ).skill
  const listSchema = z.object({ nextQueries: z.record(z.string(), z.string()) })
  assert.equal(listSchema.parse(await f.dispatch('sourcing-skills-list', {})).nextQueries[saved.id], 'alpha sport')

  // A failed first-page search must NOT advance nextQueries or skip the current query.
  failSearch = true
  const failedRun = randomUUID()
  await f.dispatch('sourcing-run-start', { operationId: failedRun, skillId: saved.id, query: 'alpha sport', mode: 'unsplash-api', searchMode: 'keyword' })
  assert.equal((await f.settled(failedRun)).status, 'error')
  assert.equal(listSchema.parse(await f.dispatch('sourcing-skills-list', {})).nextQueries[saved.id], 'alpha sport')
  failSearch = false

  const run1 = randomUUID()
  await f.dispatch('sourcing-run-start', { operationId: run1, skillId: saved.id, query: 'alpha sport', mode: 'unsplash-api', searchMode: 'keyword' })
  await f.settled(run1)
  assert.equal(listSchema.parse(await f.dispatch('sourcing-skills-list', {})).nextQueries[saved.id], 'beta sport')

  // A custom ad-hoc query does not disturb the Skill's query rotation cursor.
  const customRun = randomUUID()
  await f.dispatch('sourcing-run-start', { operationId: customRun, skillId: saved.id, query: 'custom one-off query', mode: 'unsplash-api', searchMode: 'keyword' })
  await f.settled(customRun)
  assert.equal(listSchema.parse(await f.dispatch('sourcing-skills-list', {})).nextQueries[saved.id], 'beta sport')

  const run2 = randomUUID()
  await f.dispatch('sourcing-run-start', { operationId: run2, skillId: saved.id, query: 'beta sport', mode: 'unsplash-api', searchMode: 'keyword' })
  await f.settled(run2)
  assert.equal(listSchema.parse(await f.dispatch('sourcing-skills-list', {})).nextQueries[saved.id], 'gamma sport')

  const run3 = randomUUID()
  await f.dispatch('sourcing-run-start', { operationId: run3, skillId: saved.id, query: 'gamma sport', mode: 'unsplash-api', searchMode: 'keyword' })
  await f.settled(run3)
  assert.equal(listSchema.parse(await f.dispatch('sourcing-skills-list', {})).nextQueries[saved.id], 'alpha sport')

  // Resetting history returns the default query back to index 0.
  const run4 = randomUUID()
  await f.dispatch('sourcing-run-start', { operationId: run4, skillId: saved.id, query: 'alpha sport', mode: 'unsplash-api', searchMode: 'keyword' })
  await f.settled(run4)
  assert.equal(listSchema.parse(await f.dispatch('sourcing-skills-list', {})).nextQueries[saved.id], 'beta sport')
  await f.dispatch('sourcing-skill-reset-history', { id: saved.id })
  assert.equal(listSchema.parse(await f.dispatch('sourcing-skills-list', {})).nextQueries[saved.id], 'alpha sport')
})

test('tiny distant subjects are rejected as unsuitable at preview stage before original download or crop', async t => {
  // Verify pure 9:16 scale projection across portrait and landscape geometries.
  const tinySurfer = evaluateSourcingSubjectScale({ x: 0.43, y: 0.68, width: 0.091, height: 0.069 }, 3874, 5811)
  assert.equal(tinySurfer.tooSmall, true)
  const mediumSurfer = evaluateSourcingSubjectScale({ x: 0.38, y: 0.46, width: 0.34, height: 0.16 }, 3408, 5112)
  assert.equal(mediumSurfer.tooSmall, false)
  const landscapeReadable = evaluateSourcingSubjectScale({ x: 0.4, y: 0.45, width: 0.1, height: 0.22 }, 6000, 4000)
  assert.equal(landscapeReadable.tooSmall, false)
  const landscapeTinyDot = evaluateSourcingSubjectScale({ x: 0.45, y: 0.6, width: 0.05, height: 0.09 }, 6000, 4000)
  assert.equal(landscapeTinyDot.tooSmall, true)

  const session = isolatedSession()
  const previewBytes = await image(200, 300, '#2a5a78')
  const photo = streamingPhoto('tiny-surfer')
  let originalDownloads = 0
  t.mock.method(session.api, 'photos', async () => ({ items: [photo], nextCursor: null }))
  t.mock.method(session.media, 'request', async (url: string) => {
    if (url === photo.originalUrl) originalDownloads++
    return { status: 200, bytes: previewBytes, headers: { 'content-type': 'image/png' } }
  })
  const f = await fixture(t, {
    unsplash: session,
    reply: () => ({
      ...pass,
      adaptation: {
        potential: 'crop-outpaint',
        hint: '保留中下部冲浪者与浪花。',
        focalBox: { x: 0.43, y: 0.68, width: 0.091, height: 0.069 },
      },
    }),
  })
  const id = randomUUID()
  await f.dispatch('sourcing-run-start', {
    operationId: id,
    skillId: documentarySkill.id,
    query: 'tiny surfer',
    mode: 'unsplash-api',
    searchMode: 'keyword',
    autoCrop: true,
  })
  const settledRun = await f.settled(id)
  const candidate = settledRun.candidates[0]!
  assert.equal(candidate.status, 'style-rejected')
  assert.equal(candidate.reviewStage, 'preview')
  assert.equal(candidate.review?.adaptation?.potential, 'unsuitable')
  assert.match(candidate.review?.adaptation?.hint ?? '', /占比过小/)
  assert.equal(originalDownloads, 0)
  assert.equal(f.streamingStarts.length, 0)
})

test('R5 metadata matcher intercepts explicit same-sex couple labels while preserving ordinary companionship and sports titles', () => {
  for (const blockedTitle of [
    'A gay couple holding hands walking in a park',
    'Lesbian couple portrait in autumn light',
    'Two men holding hands on a city street',
    'Two women kissing at sunset',
    'same-sex couple wedding photography',
    'https://unsplash.com/photos/a-gay-couple-holding-hands-1234',
    '公园里的男同性恋伴侣牵手散步',
    '女同性恋情侣合影',
  ]) {
    assert.ok(matchBlockedCoupleMetadata(blockedTitle), `Expected R5 metadata match for: ${blockedTitle}`)
  }
  for (const allowedTitle of [
    'two people walking down a forest path',
    'Two men playing basketball on outdoor court',
    'Two women smiling drinking coffee at cafe',
    'A mother and daughter holding hands in park',
    'Gaylord Hotel lobby architecture',
    'florist barista artisan working shop',
  ]) {
    assert.equal(matchBlockedCoupleMetadata(allowedTitle), undefined, `Did not expect R5 metadata match for: ${allowedTitle}`)
  }
})

test('R5 hard-blocks matching online titles without vision calls and enforces pixel R5 rejections across handoff', async t => {
  const bytes = await image(120, 180, '#2a4d3c')
  const session = isolatedSession()
  const items = [
    { ...galleryPhoto('gay-couple-photo'), title: 'A gay couple holding hands walking down a path' },
    { ...galleryPhoto('neutral-couple-photo'), title: 'two people walking down a path' },
  ]
  t.mock.method(session.api, 'photos', async () => ({ items, nextCursor: null }))
  t.mock.method(session.media, 'request', async () => ({ status: 200, bytes, headers: { 'content-type': 'image/png' } }))
  const f = await fixture(t, {
    unsplash: session,
    reply: () => ({
      ...pass,
      policy: {
        ...pass.policy,
        R5: { decision: 'fail', evidence: '画面呈现两名成年男性牵手亲密同行，不符合 R5 准入规则。' },
      },
    }),
  })
  const id = randomUUID()
  await f.dispatch('sourcing-run-start', {
    operationId: id,
    skillId: documentarySkill.id,
    query: 'park walk',
    mode: 'unsplash-api',
    searchMode: 'keyword',
  })
  const settledRun = await f.settled(id)
  const metadataBlocked = settledRun.candidates.find(candidate => candidate.name.includes('gay couple'))
  const pixelBlocked = settledRun.candidates.find(candidate => candidate.name === 'two people walking down a path')
  assert.ok(metadataBlocked)
  assert.ok(pixelBlocked)
  assert.equal(metadataBlocked.status, 'blocked')
  assert.equal(metadataBlocked.review?.policy.R5?.decision, 'fail')
  assert.match(metadataBlocked.review?.policy.R5?.evidence ?? '', /gay/i)
  assert.equal(pixelBlocked.status, 'blocked')
  assert.equal(pixelBlocked.review?.policy.R5?.decision, 'fail')
  // Only the neutrally titled image needed vision screening; the explicitly titled one was intercepted before calling vision.
  assert.equal(f.vision.calls.length, 1)
  await assert.rejects(
    f.dispatch('sourcing-handoff-crop', { id, operationId: randomUUID(), name: 'Blocked batch', candidateIds: [metadataBlocked.id] }),
    conflict,
  )
  await assert.rejects(
    f.dispatch('sourcing-handoff-crop', { id, operationId: randomUUID(), name: 'Blocked pixel batch', candidateIds: [pixelBlocked.id] }),
    conflict,
  )
})
