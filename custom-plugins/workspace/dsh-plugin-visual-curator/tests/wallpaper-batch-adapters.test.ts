/** Keyless adapter tests use real source files and validators; scripted replies are not visual acceptance. */
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdtemp, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test, { type TestContext } from 'node:test'
import sharp from 'sharp'
import { CuratorDomain } from '../src/domain/curator.ts'
import { DomainRepository, MemoryDomainAdapter } from '../src/domain/repository.ts'
import { CropTests } from '../src/host/crop-test.ts'
import { settingsSchema } from '../src/host/config.ts'
import type { WallpaperBatchAgentBinding, WallpaperBatchAgentRequest, WallpaperBatchAgents } from '../src/host/native-wallpaper-batch-agent.ts'
import { BudgetLedger, dataOf, executionSchema, toJson, type WorkContext } from '../src/host/runtime.ts'
import { WallpaperPreparations } from '../src/host/wallpaper-preparation.ts'
import { AssetFiles } from '../src/media/assets.ts'
import { assetSchema, imageVersionSchema, runSchema, type CuratorRecord } from '../src/shared/model.ts'
import { wallpaperStateSchema } from '../src/shared/wallpaper.ts'
import { wallpaperPreparationInstructions } from '../src/shared/wallpaper-preparation.ts'

const subject = { name: 'Visible subject', role: 'subject', safetyClass: 'general', rect: { x: 0.4, y: 0.43, width: 0.1, height: 0.12 } } as const
const observation = {
  mode: 'single', subject: 'Visible subject', evidence: 'The source contains a complete visible subject.', sourceMedium: 'photograph', uncertainties: [],
  objectRoles: [{ ...subject, role: 'primary', entityId: 'subject', evidence: 'Intact source outline.',
    sourceIntent: { framing: 'whole', visibility: 'visible', preserve: ['The visible outline.'], relationships: [] } }],
}

async function fixture(t: TestContext, imageCount = 1) {
  const directory = await realpath(await mkdtemp(join(tmpdir(), 'curator-batch-adapters-')))
  const files = new AssetFiles(directory, { maxFileBytes: 1_000_000, maxPixels: 1_000_000, maxDimension: 3280, previewMaxDimension: 720, maxStorageBytes: 10_000_000 })
  const repository = new DomainRepository('batch-adapters', new MemoryDomainAdapter())
  const domain = new CuratorDomain('batch-adapters', repository, { verifyImage: image => files.verifyReference(image.blob) })
  t.after(async () => { await repository.close(); await rm(directory, { recursive: true, force: true }) })
  const config = settingsSchema.parse({ limits: { maxVisionCalls: 40 } })
  const binding: WallpaperBatchAgentBinding = { version: 'native-batch-agent-v1', sessionId: randomUUID(), workspaceId: 'fixture-workspace',
    workspacePath: directory, provider: 'fixture', model: 'vision', maxActiveSubagents: 6 }
  const images = await Promise.all(Array.from({ length: imageCount }, async (_value, index) => {
    const bytes = await sharp({ create: { width: 144, height: 256, channels: 3, background: index ? '#285a8c' : '#8c5a28' } }).png().toBuffer()
    const { blob } = await files.savePreviewEvidence(bytes, 'image/png', new AbortController().signal)
    const asset = assetSchema.parse({ schemaVersion: 1, profileId: domain.profileId, id: `asset-${index}`, kind: 'asset', createdAt: '2026-11-23T00:00:00Z',
      familyId: `family-${index}`, source: { kind: 'local-import', description: `Source ${index}` }, access: { kind: 'profile-library' },
      originalBlob: blob, exportPermission: 'references-only', groupingStatus: 'unreviewed' })
    const image = imageVersionSchema.parse({ schemaVersion: 1, profileId: domain.profileId, id: `source-${index}`, kind: 'imageVersion', createdAt: asset.createdAt,
      assetId: asset.id, versionKind: 'normalized', blob, geometry: { width: 144, height: 256, colorSpace: 'srgb', processorVersion: 'fixture-source' } })
    return { asset, image, bytes }
  }))
  await repository.commit({ aggregateId: 'fixture-sources', expectedRevision: 0, operationId: 'sources', request: {}, records: images.flatMap(row => [row.asset, row.image]), state: {} })
  const initial = wallpaperStateSchema.parse({ version: 2, sourceRunId: 'fixture-run', skillVersion: 'fixture', budgetStopped: false,
    items: images.map(row => ({ imageVersionId: row.image.id, familyId: row.asset.familyId, status: 'queued' })) })
  const spec = executionSchema.parse({ kind: 'crop', config, input: { workflow: 'wallpaper-direct-v1' }, fixed: {
    wallpaper: config.wallpaper, wallpaperBatchAgent: binding, wallpaperPreparationInstructions, initialWallpaperState: initial,
  }, specDigest: 'fixture-spec' })
  const ledger = new BudgetLedger(config.limits)
  let run = runSchema.parse({ schemaVersion: 1, profileId: domain.profileId, id: 'fixture-run', kind: 'run', createdAt: '2026-11-23T00:00:00Z',
    owner: { kind: 'profile' }, revision: 1, status: 'running', stage: 'planning', spec: toJson(spec),
    data: { attemptId: randomUUID(), attempts: 1, budget: ledger.snapshot(), checkpoint: {}, counts: {}, warnings: [], resultIds: [], requestIds: [], autoResume: false } })
  await repository.commit({ aggregateId: `run:${run.id}`, expectedRevision: 0, operationId: 'run', request: {}, records: [run], state: {} })
  let saving = Promise.resolve()
  const ctx: WorkContext = {
    runId: run.id, spec, signal: new AbortController().signal, ledger, current: () => run, checkAdmission() {}, report() {},
    request: async () => { throw new Error('these adapters must not dispatch compatible HTTP requests') },
    save(stage, patch, records: CuratorRecord[] = []) {
      saving = saving.then(async () => {
        const manifest = repository.manifest(`run:${run.id}`)
        assert.ok(manifest)
        const next = runSchema.parse({ ...run, revision: run.revision + 1, stage, data: toJson({ ...dataOf(run), ...patch, budget: ledger.snapshot() }) })
        await repository.commit({ aggregateId: `run:${run.id}`, expectedRevision: manifest.revision, operationId: randomUUID(), request: {}, records: [...records, next], state: {} })
        run = next
      })
      return saving
    },
  }
  return { files, domain, repository, images, binding, ctx, ledger, initial }
}

function batchAgents(binding: WallpaperBatchAgentBinding, reply: (request: WallpaperBatchAgentRequest) => unknown | Promise<unknown>) {
  const calls: WallpaperBatchAgentRequest[] = []
  const receipts: { childSessionId: string; commitCallId: string; turn: number }[] = []
  const service: WallpaperBatchAgents = {
    preflight: async () => binding, ensure: async () => {}, release: async () => {},
    perform: async () => { throw new Error('source adapters must not execute generation operations') },
    async ask(actual, request, _signal, onMetadata, _onDelta, onRequest) {
      assert.deepEqual(actual, binding)
      calls.push(request)
      const childSessionId = randomUUID()
      for (const role of ['main', 'child'] as const) await onRequest?.({ role, sessionId: role === 'main' ? binding.sessionId : childSessionId,
        requestId: request.descriptor.requestId, provider: binding.provider, model: binding.model })
      const value = await reply(request)
      request.validateOutput?.({ proposal: value })
      const receipt = { childSessionId, commitCallId: `fixture-evidence-call-${receipts.length + 1}`, turn: receipts.length + 1 }
      receipts.push(receipt)
      await onMetadata?.(toJson(receipt))
      return { proposal: value }
    },
  }
  return { service, calls, receipts }
}

function cropProposal(request: WallpaperBatchAgentRequest, unknown = false) {
  return { kind: 'crop', left: 0, top: 0, width: 144, summary: 'Keyless source crop fixture.', subjectRegions: [subject],
    ...(request.descriptor.requestId.endsWith(':plan') ? {} : { edges: request.images.slice(1).map(image => ({ id: image.role.replace(/\.png$/, ''),
      result: unknown ? 'unknown' : 'clear', ...(unknown ? { part: 'The visible endpoint cannot be established.' } : {}) })) }) }
}

test('crop batch mode publishes independent images together and retains one final failure without stopping another', { timeout: 5000 }, async t => {
  const f = await fixture(t, 2)
  const bothReady = Promise.withResolvers<void>()
  let ready = 0
  const native = batchAgents(f.binding, async request => {
    if (request.descriptor.requestId.endsWith(':plan')) {
      if (++ready === 2) bothReady.resolve()
      await bothReady.promise
      if (request.imageVersionId === 'source-0') return { ...cropProposal(request), subjectRegions: [{ ...subject, rect: { x: 0, y: 0, width: 1, height: 1 } }] }
    }
    return cropProposal(request)
  })
  const engine = new CropTests(f.domain, f.files, () => { throw new Error('the historical crop Session must not be opened') })
  assert.equal(await engine.run(f.ctx, native.service, f.binding), 'partial-failure')
  const state = wallpaperStateSchema.parse(dataOf(f.ctx.current()).checkpoint.wallpaper)
  assert.equal(state.items[0]?.status, 'technical-failed')
  assert.equal(state.items[0]?.errorCode, 'constraint-conflict', 'native submission still enforces the original crop safety validator')
  assert.equal(state.items[1]?.status, 'crop-ready')
  assert.equal(ready, 2)
  assert.equal(native.calls.length, 3)
  assert.equal(f.ledger.snapshot().vision, 6, 'three physical main/child pairs, without logical reservations')
  const successful = native.calls.find(call => call.imageVersionId === 'source-1' && call.descriptor.requestId.endsWith(':edges'))
  assert.ok(successful)
  const receipt = f.repository.manifest(`crop-test-request:${successful.descriptor.requestId}`)
  assert.ok(receipt)
  assert.deepEqual(receipt.state, { sessionId: native.receipts[1]?.childSessionId, runId: f.ctx.runId, imageId: 'source-1', revision: 1,
    phase: 'checking', expectedEdges: successful.images.slice(1).map(image => image.role.replace(/\.png$/, '')),
    decision: { callId: native.receipts[1]?.commitCallId, turn: native.receipts[1]?.turn, proposal: cropProposal(successful) } })
  const count = native.calls.length
  await engine.run(f.ctx, native.service, f.binding)
  assert.equal(native.calls.length, count, 'terminal image evidence is retained without another request')
  const previewId = state.items[1]?.cropTest?.previewId
  assert.ok(previewId)
  const preview = f.domain.require('imageVersion', previewId)
  assert.equal(preview.processing?.sourceDigest, f.images[1]?.image.blob.digest)
  const expected = f.images[1]
  assert.ok(expected)
  assert.deepEqual(await sharp(await f.files.read(preview.blob, f.ctx.signal)).raw().toBuffer(), await sharp(expected.bytes).raw().toBuffer())
})

test('crop batch mode retains unknown source-edge evidence instead of publishing a preview', async t => {
  const f = await fixture(t)
  const native = batchAgents(f.binding, request => cropProposal(request, true))
  const engine = new CropTests(f.domain, f.files, () => undefined)
  assert.equal(await engine.run(f.ctx, native.service, f.binding), 'partial-failure')
  const item = wallpaperStateSchema.parse(dataOf(f.ctx.current()).checkpoint.wallpaper).items[0]
  assert.equal(item?.cropTest?.phase, 'needs-evidence')
  assert.equal(item?.cropTest?.previewId, undefined)
  assert.ok(item?.cropTest?.checked?.edges?.every(edge => edge.result === 'unknown'))
})

for (const mode of ['clear', 'unknown', 'foreign-id'] as const) test(`preparation batch mode preserves ${mode} strip evidence and actual receipt accounting`, async t => {
  const f = await fixture(t)
  const source = f.images[0]
  const item = f.initial.items[0]
  assert.ok(source && item)
  const native = batchAgents(f.binding, request => {
    assert.equal(request.images[0]?.bytes, source.bytes)
    if (request.label === 'Preparation observation') return observation
    return { findings: request.images.slice(1).map(image => ({ id: mode === 'foreign-id' ? 'not-a-listed-strip' : image.role.replace(/\.png$/, ''),
      result: mode === 'unknown' ? 'unknown' : 'clear', ...(mode === 'unknown' ? { part: 'Unresolved source endpoint.' } : {}) })), summary: 'Exact supplied source strips.' }
  })
  const engine = new WallpaperPreparations(() => { throw new Error('historical Lead/worker creation is forbidden for the new binding') }, () => native.service)
  const save = async () => { await f.ctx.save('planning', { checkpoint: { wallpaper: toJson(f.initial) } }) }
  if (mode === 'foreign-id') {
    await assert.rejects(engine.decide(f.ctx, item, source.image, source.bytes, f.ctx.spec.config.wallpaper, save), /Unexpected strip ID/)
    assert.equal(item.preparation?.receipts.length, 1, 'the invalid native result cannot become a saved accepted edge receipt')
    assert.equal(item.preparation?.crop, undefined)
  } else {
    const decision = await engine.decide(f.ctx, item, source.image, source.bytes, f.ctx.spec.config.wallpaper, save)
    assert.equal(decision.kind, mode === 'clear' ? 'crop' : 'hold')
    assert.deepEqual(item.preparation?.observation?.objectRoles[0]?.rect, subject.rect)
    if (mode === 'unknown') assert.equal(item.preparation?.phase, 'needs-evidence')
    assert.deepEqual(item.preparation?.receipts.map(receipt => ({ childSessionId: receipt.childSessionId, commitCallId: receipt.callId, turn: receipt.turn })), native.receipts)
    const calls = native.calls.length, receipts = structuredClone(item.preparation?.receipts)
    await engine.decide(f.ctx, item, source.image, source.bytes, f.ctx.spec.config.wallpaper, save)
    assert.equal(native.calls.length, calls)
    assert.deepEqual(item.preparation?.receipts, receipts, 'replay retains the accepted child and tool identities')
  }
  assert.equal(f.ledger.snapshot().vision, native.calls.length * 2)
  assert.ok(native.calls.every(call => call.descriptor.instructions.includes('taskId') && call.descriptor.instructions.includes('result')))
})

for (const invalid of ['entity-id', 'forbidden-focus'] as const) test(`batch submission keeps the original ${invalid} refinement after tool projection`, async t => {
  const f = await fixture(t)
  const source = f.images[0], item = f.initial.items[0], entity = observation.objectRoles[0]
  assert.ok(source && item && entity)
  const native = batchAgents(f.binding, () => ({ ...observation, objectRoles: [invalid === 'entity-id' ? { ...entity, entityId: 'INVALID!' }
    : { ...entity, sourceIntent: { ...entity.sourceIntent, layoutFocus: subject.rect } }] }))
  const engine = new WallpaperPreparations(() => undefined, () => native.service)
  await assert.rejects(engine.decide(f.ctx, item, source.image, source.bytes, f.ctx.spec.config.wallpaper, async () => {}), error => error instanceof Error && error.name === 'ZodError')
  assert.equal(item.preparation?.receipts.length, 0)
  assert.equal(native.receipts.length, 0)
  assert.equal(f.ledger.snapshot().vision, 2, 'invalid outputs do not refund dispatched requests')
})
