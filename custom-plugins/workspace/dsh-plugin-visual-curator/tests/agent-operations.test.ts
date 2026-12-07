/** Approval admission, plan ownership, and one-shot execution. */
import assert from 'node:assert/strict'
import test from 'node:test'
import type { Agent } from '@deepseek-ai/dsh-agent'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { ToolCallId } from '@deepseek-ai/dsh-llm/types'
import type { ApprovalOutcome } from '@deepseek-ai/dsh-user-approval'
import type { SessionId } from '@deepseek-ai/dsh-session'
import { CuratorAgentOperations, assertHumanApproval, type ApplyAgentPlanInput, type HumanApprovalReceipt } from '../src/host/agent-operations.ts'
import type { DomainActor } from '../src/shared/model.ts'
import { limitsSchema } from '../src/host/config.ts'
import { importedRecords } from '../src/host/imports.ts'
import type { ImportedFiles } from '../src/media/index.ts'

const actor: DomainActor = { kind: 'agent', id: 'session', sessionId: 'session', profileId: 'profile' }
const sessionId = brandString<SessionId>('session')
// Only identity fields are read by this state-machine unit; real approval auditing has integration coverage.
const agent = { id: sessionId, session: { id: sessionId } } as Agent
const callId = brandString<ToolCallId>('call')
const reason = { en: 'Start this exact operation.', zh: '启动这项确切操作。' }
const errorCode = (code: string) => ({ code })
function setup(outcome: ApprovalOutcome = 'allowed-once') {
  const operations = new CuratorAgentOperations({ profileId: 'profile', planTtlMs: () => 600_000, signal: new AbortController().signal })
  const args = { nested: { ids: ['image'] } }
  const plan = operations.createPlan({ actor, mode: 'curator', kind: 'sourcing-local-start', args, snapshotDigest: 'snapshot', summary: { images: 1 }, approvalReason: 'Start operation', displayReason: reason })
  let executed = 0, verified = 0, asked = 0
  const input: ApplyAgentPlanInput<typeof args, string> = {
    actor, mode: 'curator', planId: plan.planId, agent, callId, toolName: 'apply_plan', signal: new AbortController().signal,
    approval: { request: async request => { asked++; assert.equal(request.agent, agent); assert.equal(request.callId, callId); assert.deepEqual(request.displayReason, reason); return outcome } },
    verifySnapshot: () => { verified++; return 'snapshot' },
    execute: ({ plan: applied, receipt, signal }) => {
      executed++
      assert.equal(applied.operationId, plan.planId)
      assert.equal(applied.state, 'used')
      assert.equal(signal.aborted, false)
      assertHumanApproval(receipt, { actor, profileId: 'profile' })
      assert.equal(receipt.callId, callId)
      assert.equal(receipt.snapshotDigest, 'snapshot')
      assert.equal(receipt.confirmedBy.confirmationMethod, 'import-confirmation')
      assert.equal(receipt.confirmedBy.id, `approval:session:${plan.planId}`)
      assert.equal(actor.kind, 'agent')
      return 'result'
    },
  }
  return { operations, args, plan, input, counts: () => ({ executed, verified, asked }) }
}

test('one formal allowed-once decision consumes the plan and preserves immutable arguments', async () => {
  const state = setup()
  state.args.nested.ids.push('later')
  assert.deepEqual(state.plan.frozenArgs.nested.ids, ['image'])
  assert.equal(Object.isFrozen(state.plan.frozenArgs.nested.ids), true)
  assert.equal(await state.operations.applyPlan(state.input), 'result')
  assert.deepEqual(state.counts(), { executed: 1, verified: 2, asked: 1 })
  await assert.rejects(state.operations.applyPlan(state.input), errorCode('AGENT_PLAN_UNAVAILABLE'))
  state.operations.dispose()
})

test('the plan locks before its first asynchronous snapshot read', async () => {
  const state = setup(), entered = Promise.withResolvers<void>(), release = Promise.withResolvers<void>()
  const applying = state.operations.applyPlan({ ...state.input, verifySnapshot: async () => { entered.resolve(); await release.promise; return 'snapshot' } })
  await entered.promise
  await assert.rejects(state.operations.applyPlan(state.input), errorCode('AGENT_PLAN_UNAVAILABLE'))
  release.resolve()
  assert.equal(await applying, 'result')
  state.operations.dispose()
})

for (const outcome of ['rejected', 'cancelled', 'unavailable'] as const) {
  test(`${outcome} never executes; only rejected permanently consumes the plan`, async () => {
    const state = setup(outcome)
    await assert.rejects(state.operations.applyPlan(state.input), { name: 'ApprovalError', code: `APPROVAL_${outcome.toUpperCase()}` })
    assert.equal(state.counts().executed, 0)
    const retry = { ...state.input, approval: { request: async () => 'allowed-once' as const } }
    if (outcome === 'rejected') await assert.rejects(state.operations.applyPlan(retry), errorCode('AGENT_PLAN_UNAVAILABLE'))
    else assert.equal(await state.operations.applyPlan(retry), 'result')
    state.operations.dispose()
  })
}

for (const changedAfterApproval of [false, true]) {
  test(`snapshot changes ${changedAfterApproval ? 'after' : 'before'} approval invalidate the plan`, async () => {
    const state = setup()
    let reads = 0
    await assert.rejects(state.operations.applyPlan({ ...state.input, verifySnapshot: () => ++reads === (changedAfterApproval ? 2 : 1) ? 'changed' : 'snapshot' }), errorCode('AGENT_PLAN_CHANGED'))
    assert.equal(state.counts().executed, 0)
    assert.equal(state.counts().asked, changedAfterApproval ? 1 : 0)
    await assert.rejects(state.operations.applyPlan(state.input), errorCode('AGENT_PLAN_UNAVAILABLE'))
    state.operations.dispose()
  })
}

test('disposal prevents a pending late grant from entering the executor', async () => {
  const state = setup(), asked = Promise.withResolvers<void>(), answer = Promise.withResolvers<ApprovalOutcome>()
  const applying = state.operations.applyPlan({ ...state.input, approval: { request: async () => { asked.resolve(); return answer.promise } } })
  await asked.promise
  state.operations.dispose()
  answer.resolve('allowed-once')
  await assert.rejects(applying, { name: 'AbortError' })
  assert.equal(state.counts().executed, 0)
  assert.throws(() => state.operations.createPlan({ actor, mode: 'wallpaper', kind: 'wallpaper-control', args: {}, summary: {}, snapshotDigest: 'snapshot', approvalReason: 'control', displayReason: reason }), errorCode('AGENT_PLAN_UNAVAILABLE'))
})

test('a caller abort immediately after the grant never executes', async () => {
  const state = setup(), controller = new AbortController()
  await assert.rejects(state.operations.applyPlan({ ...state.input, signal: controller.signal, approval: { request: async () => { controller.abort(); return 'allowed-once' } } }), { name: 'AbortError' })
  assert.equal(state.counts().executed, 0)
  state.operations.dispose()
})

test('plan ownership checks reject another preset, session, profile and mismatched real agent', async () => {
  const state = setup()
  for (const update of [{ mode: 'wallpaper' as const }, { actor: { ...actor, sessionId: 'other' } }, { actor: { ...actor, profileId: 'other' } }, { actor: { ...actor, kind: 'human' as const } }]) {
    await assert.rejects(state.operations.applyPlan({ ...state.input, ...update }), errorCode('AGENT_PLAN_UNAVAILABLE'))
  }
  assert.equal(state.counts().asked, 0)
  assert.equal(await state.operations.applyPlan(state.input), 'result')
  state.operations.dispose()
})

test('the merged unified preset plans and applies both business catalogs, while split presets stay exclusive', async () => {
  const operations = new CuratorAgentOperations({ profileId: 'profile', planTtlMs: () => 600_000, signal: new AbortController().signal })
  const kinds = ['sourcing-auto-start', 'sourcing-local-start', 'wallpaper-start'] as const
  try {
    for (const kind of kinds) {
      const plan = operations.createPlan({ actor, mode: 'unified', kind, args: {}, snapshotDigest: 'snapshot', summary: {}, approvalReason: 'Start', displayReason: reason })
      let executed = 0
      const result = await operations.applyPlan({ actor, mode: 'unified', planId: plan.planId, agent, callId, toolName: 'vc_operation_apply', signal: new AbortController().signal,
        approval: { request: async () => 'allowed-once' }, verifySnapshot: () => 'snapshot', execute: () => { executed++; return kind } })
      assert.equal(result, kind)
      assert.equal(executed, 1)
    }
    // A split preset keeps rejecting the other catalog and cannot apply a unified plan.
    assert.throws(() => operations.createPlan({ actor, mode: 'curator', kind: 'wallpaper-start', args: {}, snapshotDigest: 'snapshot', summary: {}, approvalReason: 'Start', displayReason: reason }), errorCode('invalid-input'))
    assert.throws(() => operations.createPlan({ actor, mode: 'wallpaper', kind: 'sourcing-auto-start', args: {}, snapshotDigest: 'snapshot', summary: {}, approvalReason: 'Start', displayReason: reason }), errorCode('invalid-input'))
    const unified = operations.createPlan({ actor, mode: 'unified', kind: 'sourcing-auto-start', args: {}, snapshotDigest: 'snapshot', summary: {}, approvalReason: 'Start', displayReason: reason })
    for (const mode of ['curator', 'wallpaper'] as const) {
      await assert.rejects(operations.applyPlan({ actor, mode, planId: unified.planId, agent, callId, toolName: 'vc_operation_apply', signal: new AbortController().signal,
        approval: { request: async () => 'allowed-once' }, verifySnapshot: () => 'snapshot', execute: () => 'unreachable' }), errorCode('AGENT_PLAN_UNAVAILABLE'))
    }
  } finally { operations.dispose() }
})

test('a structural human confirmation cannot replace a service-issued receipt', () => {
  const forged = { sessionId: 'session', profileId: 'profile', callId, planId: 'plan', approvedAt: new Date().toISOString(), confirmedBy: { kind: 'authenticated-human', id: 'human', confirmationMethod: 'client-action', confirmedAt: new Date().toISOString() } } as HumanApprovalReceipt
  assert.throws(() => assertHumanApproval(forged, { actor, profileId: 'profile' }), { name: 'ApprovalError', code: 'APPROVAL_UNAVAILABLE' })
})

test('host preflight UUID remains the execution operation id and long confirmation ids are bounded', async () => {
  const state = setup()
  let seen = false
  const longActor = { ...actor, id: 's'.repeat(256), sessionId: 's'.repeat(256) }
  const id = brandString<SessionId>(longActor.sessionId)
  const planId = '9e1ca16c-e321-43b1-94b1-5474e457386b'
  const plan = state.operations.createPlan({ planId, actor: longActor, mode: 'wallpaper', kind: 'wallpaper-control', args: {}, snapshotDigest: 'snapshot', summary: null, approvalReason: 'Control', displayReason: reason })
  assert.equal(plan.operationId, planId)
  await state.operations.applyPlan({ ...state.input, planId, actor: longActor, mode: 'wallpaper', agent: { id, session: { id } } as Agent, approval: { request: async () => 'allowed-once' }, execute: ({ receipt }) => { seen = true; assertHumanApproval(receipt, { actor: longActor, profileId: 'profile' }); assert.ok(receipt.confirmedBy.id.length <= 256); return 'done' } })
  assert.equal(seen, true)
  state.operations.dispose()
})

test('an absent approval service fails closed and leaves the plan available for an audited retry', async () => {
  const state = setup()
  await assert.rejects(state.operations.applyPlan({ ...state.input, approval: undefined }), { name: 'ApprovalError', code: 'APPROVAL_UNAVAILABLE' })
  assert.deepEqual(state.counts(), { executed: 0, verified: 0, asked: 0 })
  assert.equal(await state.operations.applyPlan(state.input), 'result')
  state.operations.dispose()
})

test('an unaudited service failure never grants execution and preserves its private cause', async () => {
  const state = setup(), failure = new Error('audit append failed')
  await assert.rejects(state.operations.applyPlan({ ...state.input, approval: { request: async () => { throw failure } } }), { name: 'ApprovalError', code: 'APPROVAL_UNAVAILABLE', cause: failure })
  assert.equal(state.counts().executed, 0)
  assert.equal(await state.operations.applyPlan(state.input), 'result')
  state.operations.dispose()
})

test('an expired plan is unavailable before approval is dispatched', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: 1000 })
  const state = setup()
  t.mock.timers.tick(600_000)
  await assert.rejects(state.operations.applyPlan(state.input), errorCode('AGENT_PLAN_UNAVAILABLE'))
  assert.equal(state.counts().asked, 0)
  state.operations.dispose()
})

test('plan lifetime and result byte budget expose validated deployment limits', () => {
  const defaults = limitsSchema.parse({})
  assert.equal(defaults.agentPlanTtlMs, 600_000)
  assert.equal(defaults.agentResultMaxBytes, 120_000)
  for (const agentPlanTtlMs of [0, 1.5, 3_600_001]) assert.equal(limitsSchema.safeParse({ agentPlanTtlMs }).success, false)
  for (const agentResultMaxBytes of [4095, 4096.5, 1_048_577]) assert.equal(limitsSchema.safeParse({ agentResultMaxBytes }).success, false)
  assert.equal(limitsSchema.parse({ agentPlanTtlMs: 3_600_000, agentResultMaxBytes: 4096 }).agentResultMaxBytes, 4096)
  assert.equal(limitsSchema.parse({ agentResultMaxBytes: 1_048_576 }).agentResultMaxBytes, 1_048_576)
})

test('explicit import access and approval confirmation preserve the real agent actor', async () => {
  const state = setup()
  const blob = { digest: 'a'.repeat(64), byteLength: 1, mime: 'image/png', storageRef: 'blobs/source' } as const
  const image = { blob, width: 10, height: 20, sourceOrientation: 1, processorVersion: 'fixture', colorSpace: 'srgb' } as const
  const files: ImportedFiles = { originalBlob: blob, normalized: image, preview: image }
  await state.operations.applyPlan({ ...state.input, execute: ({ receipt }) => {
    const imported = importedRecords('profile', actor, files, { kind: 'local-import', description: 'approved.png' }, 'bytes-allowed', { access: { kind: 'profile-library' }, confirmedBy: receipt.confirmedBy })
    assert.deepEqual(imported.asset.access, { kind: 'profile-library' })
    assert.deepEqual(imported.asset.exportConfirmedBy, receipt.confirmedBy)
    assert.equal(actor.kind, 'agent')
    const human = { ...actor, kind: 'human' as const, id: 'human' }
    const oldDefault = importedRecords('profile', human, files, { kind: 'local-import', description: 'human.png' }, 'bytes-allowed')
    assert.deepEqual(oldDefault.asset.access, { kind: 'session-run', sessionId: 'session' })
    assert.equal(oldDefault.asset.exportConfirmedBy?.id, 'human')
    const noGrant = importedRecords('profile', actor, files, { kind: 'local-import', description: 'reference.png' })
    assert.equal(noGrant.asset.exportConfirmedBy, undefined)
    return 'done'
  } })
  state.operations.dispose()
})

test('a business executor failure leaves the approved plan consumed', async () => {
  const state = setup(), failure = new Error('business mutation failed')
  await assert.rejects(state.operations.applyPlan({ ...state.input, execute: () => { throw failure } }), failure)
  await assert.rejects(state.operations.applyPlan(state.input), errorCode('AGENT_PLAN_UNAVAILABLE'))
  assert.equal(state.counts().asked, 1)
  state.operations.dispose()
})
