/** Approved business methods preserve original identities and recheck state under admission serialization. */
import assert from 'node:assert/strict'
import test from 'node:test'
import { mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import sharp from 'sharp'
import type { Agent } from '@deepseek-ai/dsh-agent'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { SessionId } from '@deepseek-ai/dsh-session'
import type { ToolCallId } from '@deepseek-ai/dsh-llm/types'
import type { JobHooks, JobId, JobRegistry } from '@deepseek-ai/dsh-jobs'
import { CuratorDomain } from '../src/domain/curator.ts'
import { contentDigest, DomainRepository, MemoryDomainAdapter } from '../src/domain/repository.ts'
import { AssetFiles } from '../src/media/assets.ts'
import { CuratorAgentOperations, type HumanApprovalReceipt } from '../src/host/agent-operations.ts'
import { DirectCropTasks } from '../src/host/direct-crop.ts'
import type { CropTestSessions } from '../src/host/native-crop-test-session.ts'
import { resolveConfig } from '../src/host/config.ts'
import { dataOf, RunEngine, specOf, toJson, type ExecutionSpec } from '../src/host/runtime.ts'
import { WallpaperWorkflows } from '../src/host/wallpaper-workflow.ts'
import { runSchema, type DomainActor } from '../src/shared/model.ts'

const actor: DomainActor = { kind: 'agent', id: 'own-session', sessionId: 'own-session', profileId: 'profile' }
const human: DomainActor = { kind: 'human', id: 'profile-owner', profileId: 'profile' }
const signal = () => new AbortController().signal
class Jobs implements Pick<JobRegistry, 'start'> {
  readonly hooks: JobHooks[] = []
  start: JobRegistry['start'] = input => {
    const id = brandString<JobId>(`job-${this.hooks.length}`)
    this.hooks.push(input.run({ id, append() {}, updateProgress() {} }))
    return id
  }
  async drain() { await Promise.all(this.hooks.map(hook => hook.done)) }
}
async function approved<T>(snapshotDigest: string, execute: (receipt: HumanApprovalReceipt) => Promise<T> | T): Promise<T> {
  const operations = new CuratorAgentOperations({ profileId: actor.profileId, planTtlMs: () => 600_000, signal: signal() })
  const plan = operations.createPlan({ actor, mode: 'wallpaper', kind: 'wallpaper-start', args: {}, snapshotDigest, summary: {}, approvalReason: 'Process these selected originals.', displayReason: { en: 'Process these selected originals.', zh: '处理选定的原图。' } })
  const id = brandString<SessionId>(actor.sessionId!)
  // This business-layer fixture supplies only the identity inspected by the plan owner; formal audit integration is covered by the service fixture.
  const agent = { id, session: { id } } as Agent
  try {
    return await operations.applyPlan({ actor, mode: 'wallpaper', planId: plan.planId, agent, callId: brandString<ToolCallId>(`call-${plan.planId}`), toolName: 'apply_plan', signal: signal(), approval: { request: async () => 'allowed-once' }, verifySnapshot: () => snapshotDigest, execute: ({ receipt }) => execute(receipt) })
  } finally { operations.dispose() }
}
async function fixture() {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'curator-approved-')))
  const repository = new DomainRepository('profile', new MemoryDomainAdapter()), domain = new CuratorDomain('profile', repository), jobs = new Jobs()
  const config = resolveConfig({ vision: { backend: 'compatible', endpoint: 'https://vision.example.test/chat', model: 'fixture' }, wallpaper: { repairPolicy: { mode: 'preserve' }, processing: { acceptance: { version: 'strict-v1' } } } })
  const files = new AssetFiles(join(root, 'images'), { maxFileBytes: 1_000_000, maxPixels: 1_000_000, maxDimension: 1000, previewMaxDimension: 100, maxStorageBytes: 10_000_000 })
  const engine = new RunEngine(repository, jobs)
  const wallpaper = new WallpaperWorkflows({ domain, files, engine, config: () => config, vision: async () => { throw new Error('No model dispatch is expected') }, source: async () => { throw new Error('No source dispatch is expected') }, media: () => { throw new Error('No media dispatch is expected') }, skill: () => ({ id: 'fixture', content: 'fixture' }) })
  let native: CropTestSessions | undefined
  const direct = new DirectCropTasks({ domain, files, engine, wallpaper, config: () => config, cropTestSessions: () => native, stop: async run => { await engine.control(run.id, 'cancel', human) } })
  const bytes = await sharp({ create: { width: 80, height: 120, channels: 3, background: '#536f53' } }).png().toBuffer()
  const path = join(root, 'original.png'); await writeFile(path, bytes)
  const input = { operationId: 'original-operation', name: 'Selected original', source: { kind: 'local' as const, files: [{ path, name: 'original.png' }] } }
  const spec: ExecutionSpec = { kind: 'search', config, input: {}, fixed: {}, specDigest: contentDigest('saved-search') }
  const cleanup = async () => { await engine.dispose(); await jobs.drain(); await repository.close(); await rm(root, { recursive: true, force: true }) }
  return { root, repository, domain, jobs, config, files, engine, wallpaper, direct, bytes, path, input, spec, setNative: (value: CropTestSessions) => { native = value }, cleanup }
}

test('profile reads admit library and own-session tasks while legacy owner methods still reject agents', async () => {
  const f = await fixture()
  try {
    const library = await f.engine.create(f.spec, human, async () => 'target-met', 'library')
    const own = await f.engine.create(f.spec, actor, async () => 'target-met', 'own')
    const foreign = await f.engine.create(f.spec, { ...actor, sessionId: 'foreign' }, async () => 'target-met', 'foreign')
    await f.jobs.drain()
    assert.equal(f.engine.getProfileRead(library.id, actor).id, library.id)
    assert.equal(f.engine.getProfileRead(own.id, actor).id, own.id)
    assert.throws(() => f.engine.getProfileRead(foreign.id, actor), { code: 'owner-denied' })
    assert.throws(() => f.engine.getProfileRead(library.id, { ...actor, profileId: 'foreign-profile' }), { code: 'owner-denied' })
    assert.throws(() => f.engine.get(library.id, actor), { code: 'owner-denied' })
    await assert.rejects(f.engine.control(library.id, 'cancel', actor), { code: 'owner-denied' })
    await assert.rejects(f.engine.addWarning(library.id, actor, 'unapproved'), { code: 'owner-denied' })
    await assert.rejects(f.direct.start(f.input, actor, signal()), { code: 'owner-denied' })
    await assert.rejects(f.direct.startPreviewReview({}, actor, signal()), { code: 'owner-denied' })
    await approved('runtime', async receipt => {
      assert.equal(f.engine.getApproved(library.id, actor, receipt).id, library.id)
      assert.throws(() => f.engine.getApproved(foreign.id, actor, receipt), { code: 'owner-denied' })
      assert.throws(() => f.engine.getApproved(library.id, { ...actor, sessionId: 'foreign' }, receipt), { code: 'APPROVAL_UNAVAILABLE' })
      const run = await f.engine.createApproved(f.spec, actor, receipt, async () => 'target-met', 'approved')
      await f.jobs.drain()
      assert.deepEqual(run.owner, { kind: 'profile' })
      assert.equal(run.id, f.engine.operationRunIdForProfile('profile', 'approved'))
      assert.notEqual(run.id, f.engine.operationRunId('approved', actor))
      await f.engine.addWarningApproved(run.id, actor, receipt, 'approved warning')
      assert.deepEqual(dataOf(f.engine.getApproved(run.id, actor, receipt)).warnings, ['approved warning'])
      assert.equal((await f.engine.controlApproved(run.id, 'cancel', actor, receipt, undefined, true, () => true)).status, 'cancelled')
    })
    assert.equal(actor.kind, 'agent')
  } finally { await f.cleanup() }
})

test('local inspection stays read-only and approved admission imports profile-owned bytes with the real confirmation', async t => {
  const f = await fixture()
  try {
    t.mock.method(f.wallpaper, 'worker', () => async () => 'target-met' as const)
    const first = await f.direct.inspectLocalStartPlan(f.input, actor, signal()), second = await f.direct.inspectLocalStartPlan(f.input, actor, signal())
    assert.equal(first.snapshotDigest, second.snapshotDigest)
    assert.equal(f.repository.list('asset').length, 0)
    assert.equal(f.repository.list('run').length, 0)
    await assert.rejects(f.files.storageFiles(), { code: 'ENOENT' })
    await approved(first.snapshotDigest, async receipt => {
      const result = await f.direct.startLocalApproved(f.input, actor, receipt, signal())
      await f.jobs.drain()
      assert.deepEqual(f.engine.getProfileRead(result.runId, actor).owner, { kind: 'profile' })
      const asset = f.repository.list('asset')[0]!
      assert.deepEqual(asset.access, { kind: 'profile-library' })
      assert.deepEqual(asset.exportConfirmedBy, receipt.confirmedBy)
      assert.equal(f.direct.listForAgent(actor).total, 1)
      assert.throws(() => f.direct.list(actor), { code: 'owner-denied' })
      assert.equal(actor.kind, 'agent')
      assert.throws(() => f.direct.startLocalApproved({ ...f.input, source: { kind: 'server', photos: [{ id: 'source', title: 'source' }] } }, actor, receipt, signal()), { code: 'invalid-input' })
    })
  } finally { await f.cleanup() }
})

test('a file changed while an approved local start waits for admission fails before its import or run creation', async t => {
  const f = await fixture()
  const importEntered = Promise.withResolvers<void>(), releaseImport = Promise.withResolvers<void>(), approvedQueued = Promise.withResolvers<void>()
  let importing: Promise<{ runId: string }> | undefined
  try {
    t.mock.method(f.wallpaper, 'worker', () => async () => 'target-met' as const)
    const other = join(f.root, 'blocking.png'); await writeFile(other, f.bytes)
    const originalImport = f.files.importFile.bind(f.files)
    let imports = 0
    t.mock.method(f.files, 'importFile', async (path: string, inputSignal?: AbortSignal) => {
      imports++
      if (path === other) { importEntered.resolve(); await releaseImport.promise }
      return originalImport(path, inputSignal)
    })
    importing = f.direct.start({ ...f.input, operationId: 'blocking', source: { kind: 'local', files: [{ path: other, name: 'blocking.png' }] } }, human, signal())
    await importEntered.promise
    const plan = await f.direct.inspectLocalStartPlan(f.input, actor, signal())
    const applying = approved(plan.snapshotDigest, receipt => {
      const pending = f.direct.startLocalApproved(f.input, actor, receipt, signal())
      approvedQueued.resolve()
      return pending
    })
    await approvedQueued.promise
    await writeFile(f.path, await sharp({ create: { width: 80, height: 120, channels: 3, background: '#123456' } }).png().toBuffer())
    releaseImport.resolve()
    await importing
    await assert.rejects(applying, { code: 'AGENT_PLAN_CHANGED' })
    await f.jobs.drain()
    assert.equal(imports, 1)
    assert.equal(f.repository.list('asset').length, 1)
    assert.equal(f.repository.list('run').length, 1)
    assert.equal(f.repository.get('run', f.engine.operationRunIdForProfile('profile', f.input.operationId)), undefined)
  } finally { releaseImport.resolve(); await importing?.catch(() => {}); await f.cleanup() }
})

test('approved continuation retains profile identity and rejects active or deferred retry admissions', async t => {
  const f = await fixture()
  try {
    t.mock.method(f.wallpaper, 'worker', () => async () => 'target-met' as const)
    const started = await f.direct.start(f.input, human, signal()); await f.jobs.drain()
    await approved('continuation', async receipt => {
      for (const action of [{ retryImage: { imageVersionId: 'image', step: 'planning' } }, { retryOriginal: { imageVersionId: 'image' } }]) {
        await assert.rejects(f.wallpaper.continueApproved({ runId: started.runId, operationId: 'deferred', ...action }, actor, receipt), { code: 'constraint-conflict' })
      }
      const next = await f.wallpaper.continueApproved({ runId: started.runId, operationId: 'continue' }, actor, receipt)
      await f.jobs.drain()
      assert.deepEqual(f.engine.getProfileRead(next.runId, actor).owner, { kind: 'profile' })
      assert.equal(specOf(f.engine.getProfileRead(next.runId, actor)).input.continuationOf, started.runId)
      const saved = f.engine.getProfileRead(next.runId, actor)
      const active = runSchema.parse({ ...saved, id: 'active', status: 'running', spec: toJson({ ...specOf(saved), input: { ...specOf(saved).input, sourceRunId: 'active' } }) })
      await f.repository.commit({ aggregateId: 'run:active', expectedRevision: 0, operationId: 'active', request: {}, records: [active], state: {} })
      await assert.rejects(f.wallpaper.continueApproved({ runId: active.id, operationId: 'active-continue' }, actor, receipt), { code: 'constraint-conflict' })
      assert.equal(f.repository.manifest('wallpaper-retries:' + started.runId), undefined)
    })
  } finally { await f.cleanup() }
})

test('agent batch lists omit foreign sessions and nested wallpaper execution reads never borrow their identity', async t => {
  const f = await fixture()
  try {
    t.mock.method(f.wallpaper, 'worker', () => async () => 'target-met' as const)
    const started = await f.direct.start(f.input, human, signal()); await f.jobs.drain()
    const saved = f.engine.get(started.runId, human), savedSpec = specOf(saved)
    const foreign = runSchema.parse({ ...saved, id: 'foreign-root', owner: { kind: 'session', sessionId: 'foreign-session' }, spec: toJson({ ...savedSpec, input: { ...savedSpec.input, sourceRunId: 'foreign-root' } }) })
    const nested = runSchema.parse({ ...saved, id: 'nested-root', spec: toJson({ ...savedSpec, input: { ...savedSpec.input, sourceRunId: 'nested-root', candidateSources: [{ runId: foreign.id }] }, fixed: { ...savedSpec.fixed, previewCompletion: true } }) })
    for (const run of [foreign, nested]) await f.repository.commit({ aggregateId: 'run:' + run.id, expectedRevision: 0, operationId: run.id, request: {}, records: [run], state: {} })
    assert.equal(f.direct.listForAgent(actor).total, 2)
    assert.deepEqual(f.direct.listForAgent(actor, 0, foreign.id).batches, [])
    assert.ok(f.wallpaper.readForAgent(saved.id, actor, 0, 1))
    assert.throws(() => f.wallpaper.readForAgent(foreign.id, actor, 0, 1), { code: 'owner-denied' })
    assert.throws(() => f.wallpaper.readForAgent(nested.id, actor, 0, 1, undefined, nested.id, true), { code: 'owner-denied' })
    const image = f.repository.list('imageVersion').find(row => row.versionKind === 'normalized')!, asset = f.repository.get('asset', image.assetId)!
    const state = { version: 2, sourceRunId: saved.id, skillVersion: 'fixture', budgetStopped: false, items: [{ imageVersionId: image.id, originalId: image.id, familyId: asset.familyId, status: 'needs-review', edits: 0, attempts: [] }] }
    const legacy = runSchema.parse({ ...saved, id: 'foreign-legacy', owner: { kind: 'session', sessionId: 'foreign-session' }, spec: toJson({ ...savedSpec, input: { ...savedSpec.input, workflow: 'wallpaper-node-v1', sourceRunId: saved.id, wallpaperDelivery: true, wallpaperNode: 'crop' } }), data: toJson({ ...dataOf(saved), checkpoint: { wallpaper: state } }) })
    await f.repository.commit({ aggregateId: 'run:foreign-legacy', expectedRevision: 0, operationId: 'foreign-legacy', request: {}, records: [legacy], state: {} })
    const revision = f.repository.manifest('run:' + saved.id)!.revision
    const intake = runSchema.parse({ ...saved, revision: revision + 1, spec: toJson({ ...savedSpec, fixed: { ...savedSpec.fixed, wallpaperNodeIntake: true } }) })
    await f.repository.commit({ aggregateId: 'run:' + saved.id, expectedRevision: revision, operationId: 'legacy-intake', request: {}, records: [intake], state: {} })
    assert.throws(() => f.wallpaper.readForAgent(saved.id, actor, 0, 1, undefined, saved.id), { code: 'owner-denied' })
    assert.equal(actor.sessionId, 'own-session')
  } finally { await f.cleanup() }
})

function nativeRoute(workspacePath: string): { sessions: CropTestSessions; route: { provider: string; model: string; workspaceId: string; workspacePath: string } } {
  const route = { provider: 'native-provider', model: 'native-model', workspaceId: 'workspace', workspacePath }
  const unexpected = async () => { throw new Error('Only native route preflight is expected') }
  return { route, sessions: { options: unexpected, preflight: async () => ({ ...route }), ensure: unexpected, submit: unexpected, nextRequestId: unexpected, ask: unexpected, reconcile: unexpected, cancel: unexpected } }
}

test('local native route plans ignore reserved random Session identities and retain the resolved model choice', async () => {
  const f = await fixture()
  try {
    const native = nativeRoute(f.root); f.setNative(native.sessions)
    const input = { ...f.input, cropTest: {} }
    const first = await f.direct.inspectLocalStartPlan(input, actor, signal()), repeated = await f.direct.inspectLocalStartPlan(input, actor, signal())
    assert.equal(first.snapshotDigest, repeated.snapshotDigest)
    assert.match(JSON.stringify(first.summary), /"provider":"native-provider","model":"native-model"/u)
    native.route.model = 'changed-model'
    assert.notEqual((await f.direct.inspectLocalStartPlan(input, actor, signal())).snapshotDigest, first.snapshotDigest)
    assert.equal(f.repository.list('run').length, 0)
  } finally { await f.cleanup() }
})

test('preview approval detects a changed source revision before creation and preserves source evidence on a fresh review', async t => {
  const f = await fixture()
  try {
    t.mock.method(f.wallpaper, 'worker', () => async () => 'target-met' as const)
    const started = await f.direct.start(f.input, human, signal()); await f.jobs.drain()
    const source = f.engine.get(started.runId, human), sourceSpec = specOf(source)
    const image = f.repository.list('imageVersion').find(record => record.versionKind === 'normalized')!, preview = f.repository.list('imageVersion').find(record => record.versionKind === 'preview')!
    const asset = f.repository.get('asset', image.assetId)!
    const native = nativeRoute(f.root); f.setNative(native.sessions)
    const binding = { ...native.route, sessionId: 'd9526caf-6438-4e12-a3fb-649b4c123933' }
    const state = { version: 2, sourceRunId: 'preview-source', skillVersion: 'fixture', budgetStopped: false, items: [{ imageVersionId: image.id, originalId: image.id, familyId: asset.familyId, status: 'crop-ready', edits: 0, attempts: [], cropTest: { revision: 1, phase: 'ready', previewId: preview.id, crop: { left: 0, top: 0, width: image.geometry.width, height: image.geometry.height } } }] }
    const saved = runSchema.parse({ ...source, id: 'preview-source', revision: 1, spec: toJson({ ...sourceSpec, input: { ...sourceSpec.input, sourceRunId: 'preview-source' }, fixed: { ...sourceSpec.fixed, cropTest: binding, initialWallpaperState: state } }) })
    await f.repository.commit({ aggregateId: 'run:preview-source', expectedRevision: 0, operationId: 'preview-source', request: {}, records: [saved], state: {} })
    const input = { operationId: 'review-preview', sources: [{ runId: saved.id }] }
    const plan = await f.direct.inspectPreviewReviewPlan(input, actor, signal())
    const repeated = await f.direct.inspectPreviewReviewPlan(input, actor, signal())
    assert.equal(plan.snapshotDigest, repeated.snapshotDigest)
    const before = f.repository.list('run').length
    await assert.rejects(approved(plan.snapshotDigest, async receipt => {
      await f.repository.commit({ aggregateId: 'run:preview-source', expectedRevision: 1, operationId: 'source-revision', request: {}, records: [{ ...saved, revision: 2 }], state: {} })
      return f.direct.startPreviewReviewApproved(input, actor, receipt, signal())
    }), { code: 'AGENT_PLAN_CHANGED' })
    assert.equal(f.repository.list('run').length, before)
    const fresh = await f.direct.inspectPreviewReviewPlan(input, actor, signal())
    assert.notEqual(fresh.snapshotDigest, plan.snapshotDigest)
    await approved(fresh.snapshotDigest, async receipt => {
      const reviewed = await f.direct.startPreviewReviewApproved(input, actor, receipt, signal()); await f.jobs.drain()
      const run = f.engine.getProfileRead(reviewed.runId, actor)
      assert.deepEqual(run.owner, { kind: 'profile' })
      assert.equal(specOf(run).fixed.previewQualityReview, true)
      assert.deepEqual(specOf(f.engine.getProfileRead(saved.id, actor)).fixed.initialWallpaperState, state)
    })
  } finally { await f.cleanup() }
})
