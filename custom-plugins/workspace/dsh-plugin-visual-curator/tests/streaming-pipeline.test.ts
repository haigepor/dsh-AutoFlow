/** One streaming crop batch accepts live sourcing originals with their frozen composition guidance. */
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import sharp from 'sharp'
import { z } from 'zod'
import { contentDigest } from '../src/domain/repository.ts'
import { DirectCropTasks } from '../src/host/direct-crop.ts'
import { importedRecords } from '../src/host/imports.ts'
import { RunEngine, dataOf, toJson } from '../src/host/runtime.ts'
import { sourcingImageManifestKey } from '../src/host/sourcing.ts'
import { WallpaperWorkflows } from '../src/host/wallpaper-workflow.ts'
import { sourcingPolicyVersion, type SourcingAdaptation } from '../src/shared/sourcing.ts'
import { wallpaperDecisionSettingsSchema } from '../src/shared/wallpaper-decision.ts'
import { wallpaperReviewKeys, wallpaperStateSchema } from '../src/shared/wallpaper.ts'
import { wallpaperFixtureResponse } from './helpers/wallpaper-response.ts'
import { serviceFixture } from './helpers/service-fixture.ts'

type PlanInput = { imageVersionId: string; usage: Record<string, unknown> | undefined }
type Reviewed = { stage: 'original' | 'final'; imageId: string }

/** @param color Original background. @returns PNG bytes larger than the frozen canvas in both dimensions, so every item is a pure crop. */
async function original(color: string): Promise<Buffer> {
  return await sharp({ create: { width: 2400, height: 4000, channels: 3, background: color } }).png().toBuffer()
}

async function fixture() {
  const f = await serviceFixture(undefined, { maxVisionCalls: 40, maxRetryAttempts: 0 })
  f.service.config.wallpaper.decision = wallpaperDecisionSettingsSchema.parse({ enabled: false })
  f.service.config.wallpaper.repairPolicy = { version: 'subject-repair-v1', mode: 'preserve', maxRepeatedDefects: 2 }
  await f.service.initialize()
  const directory = join(f.root, 'streaming-originals')
  await mkdir(directory)
  const planInputs: PlanInput[] = [], reviewed: Reviewed[] = [], send = f.http.request.bind(f.http)
  f.http.request = async (url, request) => {
    if (!url.startsWith('https://vision.example.test')) return send(url, request)
    const envelope = z.object({ messages: z.array(z.object({ role: z.string(), content: z.union([z.string(), z.array(z.object({ type: z.string(), text: z.string().optional() }).passthrough())]) })) }).parse(JSON.parse(Buffer.from(request.body!).toString('utf8')))
    const content = envelope.messages.find(row => row.role === 'user')!.content
    assert.ok(Array.isArray(content))
    const descriptor = JSON.parse(content[0]!.text!)
    const input = z.object({ input: z.object({ operation: z.string(), rules: z.array(z.unknown()), requestId: z.string(), usage: z.record(z.string(), z.unknown()).optional(), images: z.array(z.object({ imageVersionId: z.string(), role: z.string() })) }) }).parse(descriptor).input
    let result: object
    if (input.operation === 'wallpaper-plan') {
      planInputs.push({ imageVersionId: input.images[0]!.imageVersionId, usage: input.usage })
      result = { version: 1, imageVersionId: input.images[0]!.imageVersionId, mode: 'single', subject: 'Isolated fixture subject', evidence: 'Scripted annotations, not a real visual judgment.', priorities: [], anchors: [], truncations: [], uncertainties: [], regions: [{ name: 'Whole subject', role: 'subject', rect: { x: 0.35, y: 0.5, width: 0.3, height: 0.2 } }, { name: 'Identity', role: 'critical', rect: { x: 0.45, y: 0.56, width: 0.05, height: 0.04 } }], reason: 'The scripted subject fits without background generation.', editPrompt: 'Continue the uniform muted background from the supplied original; preserve the protected subject and identity pixels, match the existing lighting and texture, and keep transitions continuous without inventing new objects or detail.' }
    } else {
      const source = input.images.find(image => image.role === 'wallpaper-original')!, final = input.images.find(image => image.role === 'actual-wallpaper')!
      result = { reviewVersion: 'wallpaper-review-source-v1', subject: 'Isolated fixture subject', checks: { ...Object.fromEntries(wallpaperReviewKeys.map(key => [key, { result: 'satisfied', reason: 'Isolated scripted observation.' }])), clarity: { result: 'satisfied', reason: 'Scripted clarity observation.' } }, issues: [], styleResults: [], subjectIntegrity: { mode: 'single', source: { extent: 'complete', reason: 'Isolated source extent.', imageVersionId: source.imageVersionId }, output: { extent: 'complete', reason: 'Isolated output extent.', imageVersionId: final.imageVersionId }, task: { result: 'satisfied', reason: 'Scripted task check.' } } }
    }
    return { status: 200, headers: { 'content-type': 'application/json' }, bytes: Buffer.from(JSON.stringify({ choices: [{ message: { content: JSON.stringify(wallpaperFixtureResponse(descriptor, result, f.repository.list('imageVersion'))) }, finish_reason: 'stop' }] })) }
  }
  let engine: RunEngine | undefined
  const reopen = () => {
    engine = new RunEngine(f.repository, f.jobs)
    const wallpaper = new WallpaperWorkflows({ domain: f.domain, files: f.files, engine, config: () => f.service.config, ...f.providers, skill: () => ({ id: 'streaming-fixture', content: 'No additional image work.' }) })
    return new DirectCropTasks({ domain: f.domain, files: f.files, engine, wallpaper, config: () => f.service.config,
      reviewSourcing: async (stage, image) => { reviewed.push({ stage, imageId: image.id }) },
      stop: async (run, actor) => { await engine!.control(run.id, 'cancel', actor) } })
  }
  /** @param name Display identity. @param color Original background. @param runId Owning sourcing run. @returns Archived original image-version id. */
  const archive = async (name: string, color: string, runId: string): Promise<string> => {
    const path = join(directory, `${name}.png`)
    await writeFile(path, await original(color))
    const imported = await f.files.importFile(path, new AbortController().signal)
    const saved = importedRecords(f.profileId, f.actor, imported, { kind: 'local-import', description: name }, 'bytes-allowed')
    await f.repository.commit({ aggregateId: sourcingImageManifestKey(saved.image.id), expectedRevision: 0, operationId: randomUUID(), request: {}, records: saved.records,
      state: toJson({ runId, policyVersion: sourcingPolicyVersion }) })
    return saved.image.id
  }
  return { ...f, planInputs, reviewed, reopen, archive, dispose: async () => { await engine?.dispose(); await f.cleanup() } }
}

type StreamingFixture = Awaited<ReturnType<typeof fixture>>
const note = (hint: string): SourcingAdaptation => ({ potential: 'crop-outpaint', hint })

/** @param f Fixture whose records expose the batch. @param runId Batch identity. @param count Expected passed items. @returns Completion once enough items passed. */
async function waitForPassed(f: StreamingFixture, runId: string, count: number): Promise<void> {
  const deadline = performance.now() + 30_000
  while (performance.now() < deadline) {
    const run = f.domain.repository.get('run', runId)
    assert.ok(run)
    const state = wallpaperStateSchema.safeParse(dataOf(run).checkpoint.wallpaper)
    if (state.success && state.data.items.filter(item => item.status === 'passed').length >= count) return
    await delay(25)
  }
  assert.fail(`Streaming batch ${runId} did not pass ${count} original(s)`)
}

test('one streaming batch accepts appended originals with their own frozen guidance and finishes on close', { timeout: 120_000 }, async () => {
  const f = await fixture()
  try {
    const direct = f.reopen(), sourcingRunId = randomUUID(), signal = new AbortController().signal
    const first = await f.archive('streaming-first', '#536f53', sourcingRunId), second = await f.archive('streaming-second', '#5b775a', sourcingRunId)
    const firstNote = note('Keep the vertical frame and open clock area above the subject.'), secondNote = note('Trim the empty left edge and extend the sky above the subject.')
    const { runId } = await direct.startSourcing({ operationId: 'streaming-batch-1', name: 'Streaming batch', imageIds: [first],
      sourcingNotes: { [first]: firstNote }, streamingSourcingRunId: sourcingRunId, streamingExpectedCount: 2 }, f.actor, signal)
    await waitForPassed(f, runId, 1)
    // Intake stays open, so the batch does not settle after its first frozen original.
    const holding = f.domain.require('run', runId)
    assert.equal(holding.status, 'running')
    assert.equal(direct.list(f.actor, 0, runId).batches[0]?.streamingIntakeOpen, true)
    // Appending goes through the exact-image gate before the worker is woken.
    f.reviewed.length = 0
    assert.deepEqual(await direct.appendSourcingItem({ runId, imageId: second, sourcingNote: secondNote }, f.actor, signal), { admitted: true })
    assert.deepEqual(f.reviewed, [{ stage: 'original', imageId: second }])
    await waitForPassed(f, runId, 2)
    const plans = new Map(f.planInputs.map(entry => [entry.imageVersionId, entry.usage]))
    assert.deepEqual(plans.get(first)?.sourcingAdaptation, firstNote)
    assert.deepEqual(plans.get(second)?.sourcingAdaptation, secondNote)
    await direct.closeSourcingIntake(runId)
    await f.jobs.drain()
    const settled = f.domain.require('run', runId)
    const state = wallpaperStateSchema.parse(dataOf(settled).checkpoint.wallpaper)
    assert.equal(settled.status, 'completed')
    assert.deepEqual(state.items.map(item => item.status), ['passed', 'passed'])
    assert.equal(state.items.map(item => item.imageVersionId).join(), [first, second].join())
    assert.equal(direct.list(f.actor, 0, runId).batches[0]?.streamingIntakeOpen, undefined)
    // A second admission of the same original is a no-op, so no duplicate work reaches the batch.
    assert.deepEqual(await direct.appendSourcingItem({ runId, imageId: second }, f.actor, signal), { admitted: false })
  } finally { await f.dispose() }
})

test('a cancelled streaming batch refuses further originals and cannot reopen its intake', { timeout: 120_000 }, async () => {
  const f = await fixture()
  try {
    const direct = f.reopen(), sourcingRunId = randomUUID(), signal = new AbortController().signal
    const first = await f.archive('cancelled-first', '#536f53', sourcingRunId), second = await f.archive('cancelled-second', '#5b775a', sourcingRunId)
    const { runId } = await direct.startSourcing({ operationId: 'streaming-batch-cancelled', name: 'Cancelled streaming batch', imageIds: [first],
      sourcingNotes: { [first]: note('Keep the vertical frame and open clock area above the subject.') }, streamingSourcingRunId: sourcingRunId }, f.actor, signal)
    await waitForPassed(f, runId, 1)
    await direct.stopAndRemove({ runIds: [runId], operationId: 'streaming-batch-cancel', stopActive: true }, f.actor)
    await f.jobs.drain()
    assert.deepEqual(await direct.appendSourcingItem({ runId, imageId: second }, f.actor, signal), { admitted: false, skippedReason: 'cancelled' })
    assert.equal(await direct.reopenSourcingIntake(runId), false)
  } finally { await f.dispose() }
})
