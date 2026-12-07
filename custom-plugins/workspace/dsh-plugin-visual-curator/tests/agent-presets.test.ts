/** Real Agent scopes, native tool dispatch, formal approval audits, and Visual Curator mutations. */
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import test, { type TestContext } from 'node:test'
import { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import { mountAgentLoopTestDependencies, mountAgentLoopTestHarness } from '@deepseek-ai/dsh-agent-loop-testkit'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { ToolCallId } from '@deepseek-ai/dsh-llm/types'
import type { SessionId } from '@deepseek-ai/dsh-session'
import { ToolStep } from '@deepseek-ai/dsh-tools/pipeline'
import type { ToolDefinition, ToolExecutionResult, ToolRunContext } from '@deepseek-ai/dsh-tools'
import ApprovalService, { type ApprovalOutcome } from '@deepseek-ai/dsh-user-approval'
import { setImmediate } from 'node:timers/promises'
import { z } from 'zod'
import * as preset from '../src/host/agent.ts'
import { UnsplashApi } from '../src/media/unsplash.ts'
import type { AgentMode } from '../src/host/agent-operations.ts'
import { serviceFixture } from './helpers/service-fixture.ts'

const shared = ['vc_status', 'vc_local_files_list', 'vc_operation_apply']
const generic = ['read', 'read_image', 'skill', 'job_output', 'job_list', 'job_kill', 'todo_write', 'ask_user_question']
const curator = ['vc_sourcing_skills', 'vc_sourcing_runs', 'vc_sourcing_history', 'vc_sourcing_start', 'vc_sourcing_more', 'vc_sourcing_stop', 'vc_sourcing_accept_unclear', 'vc_sourcing_handoff_crop']
const wallpaper = ['vc_wallpaper_batches', 'vc_wallpaper_read', 'vc_wallpaper_start', 'vc_wallpaper_control', 'vc_wallpaper_preview_review', 'vc_wallpaper_experience']
const forbidden = ['bash', 'write', 'edit', 'web_search', 'web_fetch', 'browser', 'subagent', 'plugin_manager', 'schedule', 'computer']

function parsed(result: ToolExecutionResult): unknown {
  assert.equal(result.isError, false, JSON.stringify(result))
  assert.equal(typeof result.value, 'string')
  return JSON.parse(String(result.value))
}
function failure(result: ToolExecutionResult, code?: string): void {
  assert.equal(result.isError, true, JSON.stringify(result))
  if (result.isError && code !== undefined) assert.equal(result.error.info?.code, code, JSON.stringify(result))
}

async function fixture(t: TestContext, approval: 'ask' | 'never' | false = 'ask', selection: Parameters<typeof serviceFixture>[2] = {}) {
  const ctx = new Context()
  const f = await serviceFixture(undefined, {}, selection)
  t.after(async () => { await f.cleanup(); await ctx.fiber.dispose() })
  await mountAgentLoopTestDependencies(ctx)
  const harness = await mountAgentLoopTestHarness(ctx)
  f.host.sessions = ctx.sessions
  ctx.provide('visualCurator', f.service)
  if (approval !== false) await ctx.plugin(ApprovalService, { policy: approval })
  await f.service.initialize()
  const bodies: string[] = [], forwards = new Map<string, (args: unknown, exec: ToolRunContext) => Promise<unknown>>()
  const definition = (name: string): ToolDefinition => ({ name, description: 'Isolated inherited tool.', parameters: { type: 'object', properties: {}, additionalProperties: true },
    output: { schema: { type: 'string' }, render: (_args, value) => [{ type: 'text', text: String(value) }] },
    execute: async (args, exec) => {
      const forward = forwards.get(name)
      if (forward) return await forward(args, exec)
      bodies.push(name)
      return JSON.stringify({ tool: name })
    },
  })
  for (const name of [...generic, ...forbidden]) ctx.effect(() => ctx.tools.register(definition(name)))
  const makeAgent = async (mode: AgentMode) => {
    const agent = await harness.create(brandString<SessionId>(randomUUID()), { provider: 'fixture', model: 'fixture' })
    agent.session.append('turn/start', { turn: 1 })
    await agent.ctx.plugin(preset, { mode }).await()
    return agent
  }
  let nextCall = 0
  const call = async (name: string, args: unknown, agent?: Agent) => {
    const callId = brandString<ToolCallId>(`preset-${++nextCall}`)
    const batch = await ctx.tools.execute({ calls: [{ type: 'tool-call', id: callId, name, arguments: JSON.stringify(args) }],
      signal: new AbortController().signal, ...(agent === undefined ? {} : { agent, toolStep: ToolStep.capture(ctx.tools, agent) }) })
    const result = batch.results[0]?.result
    assert.ok(result)
    return { result, callId }
  }
  const file = join(f.root, 'explicit-original.png')
  await writeFile(file, f.http.image)
  return { ctx, f, bodies, forwards, definition, makeAgent, call, local: { name: 'Approved local original', source: { kind: 'local', files: [{ path: file, name: 'explicit-original.png' }] } } }
}

for (const mode of ['curator', 'wallpaper', 'unified'] as const) {
  test(`${mode} exposes its exact catalog and the permitted inherited workflow tools`, async t => {
    const { ctx, makeAgent, call, bodies, definition } = await fixture(t)
    const agent = await makeAgent(mode)
    const installed = mode === 'curator' ? curator : mode === 'wallpaper' ? wallpaper : [...curator, ...wallpaper]
    assert.deepEqual(ctx.tools.getAll(agent).map(tool => tool.name).sort(), [...generic, ...shared, ...installed].sort())
    for (const tool of ctx.tools.getAll(agent)) assert.equal(tool.parameters.type, 'object', tool.name)
    // The unified preset owns both catalogs, so only unrelated tools stay unavailable.
    const foreign = mode === 'curator' ? wallpaper : mode === 'wallpaper' ? curator : []
    for (const name of [...forbidden, ...foreign]) {
      assert.equal(ctx.tools.get(name, agent), undefined, name)
      failure((await call(name, {}, agent)).result, 'owner-denied')
    }
    for (const name of generic) parsed((await call(name, {}, agent)).result)
    assert.deepEqual(bodies, generic)
    ctx.effect(() => ctx.tools.register(definition('late_unsafe_tool')))
    assert.equal(ctx.tools.get('late_unsafe_tool', agent), undefined)
    failure((await call('late_unsafe_tool', {}, agent)).result, 'owner-denied')
    assert.ok(ctx.tools.get('bash'))
    const rawStatus = parsed((await call('vc_status', {}, agent)).result)
    assert.doesNotMatch(JSON.stringify(rawStatus), /https:\/\/|credential|authorization|cookie|endpoint/i)
    const status = z.object({ sourceConfigured: z.boolean(), visionConfigured: z.boolean(), limits: z.object({ resultMaxBytes: z.number() }) }).parse(rawStatus)
    assert.equal(status.visionConfigured, true)
    assert.equal(status.limits.resultMaxBytes, 120_000)
  })
}

test('the execution hook denies a nearer forbidden registration even when it becomes visible', async t => {
  const { ctx, makeAgent, call, definition, bodies } = await fixture(t)
  const agent = await makeAgent('curator')
  agent.ctx.effect(() => agent.ctx.tools.register(definition('bash')))
  assert.ok(ctx.tools.get('bash', agent))
  const { result } = await call('bash', {}, agent)
  failure(result, 'owner-denied')
  if (result.isError) assert.equal(result.error.info?.name, 'CuratorError')
  assert.match(JSON.stringify(result.content), /unavailable in the selected Visual Curator preset/)
  assert.deepEqual(bodies, [])
})

test('a tool body called directly still requires its real Agent context', async t => {
  const { ctx, makeAgent, call, forwards } = await fixture(t)
  const agent = await makeAgent('curator')
  const status = ctx.tools.get('vc_status', agent)
  assert.ok(status)
  forwards.set('read', (args, exec) => status.execute(args, exec))
  failure((await call('read', {})).result, 'TOOL_CONTEXT_UNAVAILABLE')
})

const approvalCases: { label: string; policy: 'ask' | 'never'; answer?: ApprovalOutcome; outcome: ApprovalOutcome; code?: string }[] = [
  { label: 'allowed once', policy: 'ask', answer: 'allowed-once', outcome: 'allowed-once' },
  { label: 'rejected', policy: 'ask', answer: 'rejected', outcome: 'rejected', code: 'APPROVAL_REJECTED' },
  { label: 'cancelled', policy: 'ask', answer: 'cancelled', outcome: 'cancelled', code: 'APPROVAL_CANCELLED' },
  { label: 'unavailable without an answerer', policy: 'ask', outcome: 'unavailable', code: 'APPROVAL_UNAVAILABLE' },
  { label: 'never policy', policy: 'never', answer: 'allowed-once', outcome: 'rejected', code: 'APPROVAL_REJECTED' },
]
for (const scenario of approvalCases) {
  test(`wallpaper local import is ${scenario.label} through the formal approval service`, async t => {
    const { ctx, f, makeAgent, call, local } = await fixture(t, scenario.policy)
    const agent = await makeAgent('wallpaper')
    let prompted = 0
    if (scenario.answer) ctx.on('approval/request', async request => {
      prompted++
      assert.equal(request.agent, agent)
      assert.ok(request.displayReason?.en)
      assert.ok(request.displayReason?.zh)
      return scenario.answer!
    }, { prepend: true })
    // A permissive pre-execute policy is not a human decision for a planned operation.
    ctx.on('tools/pre-execute', async (exec, next) => exec.name === 'vc_operation_apply' ? { kind: 'allow' } : next(), { prepend: true })
    const plan = z.object({ planId: z.uuid(), requiresApproval: z.literal(true), kind: z.literal('wallpaper-start'), summary: z.json() }).parse(parsed((await call('vc_wallpaper_start', local, agent)).result))
    assert.equal(f.repository.list('asset').length, 0)
    assert.equal(f.repository.list('run').length, 0)
    assert.deepEqual(agent.session.snapshotEvents().filter(event => event.type.startsWith('approval/')), [])
    const { result, callId } = await call('vc_operation_apply', { planId: plan.planId }, agent)
    if (scenario.code) {
      failure(result, scenario.code)
      if (result.isError) assert.equal(result.error.info?.name, 'ApprovalError')
      assert.equal(f.repository.list('asset').length, 0)
      assert.equal(f.repository.list('run').length, 0)
    } else {
      const { runId } = z.object({ runId: z.string() }).parse(parsed(result))
      const run = f.repository.get('run', runId)
      assert.ok(run)
      assert.deepEqual(run.owner, { kind: 'profile' })
      const assets = f.repository.list('asset')
      assert.equal(assets.length, 1)
      assert.deepEqual(assets[0]?.access, { kind: 'profile-library' })
      assert.equal(assets[0]?.exportConfirmedBy?.id, `approval:${agent.id}:${plan.planId}`)
      assert.equal(assets[0]?.exportConfirmedBy?.confirmationMethod, 'import-confirmation')
    }
    const audit = agent.session.snapshotEvents().filter(event => event.type === 'approval/asked' || event.type === 'approval/decided')
    assert.equal(audit.length, 2)
    const [asked, decided] = audit
    assert.equal(asked?.type, 'approval/asked')
    assert.equal(decided?.type, 'approval/decided')
    if (asked?.type === 'approval/asked' && decided?.type === 'approval/decided') {
      assert.equal(asked.data.toolName, 'vc_operation_apply')
      assert.equal(asked.data.callId, callId)
      assert.match(asked.data.reason ?? '', /wallpaper-start/)
      assert.equal('displayReason' in asked.data, false)
      assert.equal(decided.data.id, asked.data.id)
      assert.equal(decided.data.outcome, scenario.outcome)
    }
    assert.equal(prompted, scenario.answer && scenario.policy === 'ask' ? 1 : 0)
  })
}

test('a direct apply body invocation fails closed without a composed approval service', async t => {
  const { ctx, f, makeAgent, call, local, forwards } = await fixture(t, false)
  const agent = await makeAgent('wallpaper')
  const plan = z.object({ planId: z.uuid() }).parse(parsed((await call('vc_wallpaper_start', local, agent)).result))
  const apply = ctx.tools.get('vc_operation_apply', agent)
  assert.ok(apply)
  forwards.set('read', (args, exec) => apply.execute(args, exec))
  failure((await call('read', { planId: plan.planId }, agent)).result, 'APPROVAL_UNAVAILABLE')
  assert.equal(f.repository.list('asset').length, 0)
  assert.equal(f.repository.list('run').length, 0)
  assert.deepEqual(agent.session.snapshotEvents().filter(event => event.type.startsWith('approval/')), [])
})

test('each preset reads its real business catalogs without approval or model work', async t => {
  const { f, makeAgent, call } = await fixture(t)
  const sourcing = await makeAgent('curator'), cropping = await makeAgent('wallpaper')
  for (const [agent, names] of [[sourcing, ['vc_sourcing_skills', 'vc_sourcing_runs', 'vc_sourcing_history']], [cropping, ['vc_wallpaper_batches', 'vc_wallpaper_experience']]] as const) {
    for (const name of names) assert.ok(parsed((await call(name, {}, agent)).result))
    assert.equal(agent.session.snapshotEvents().filter(event => event.type.startsWith('approval/')).length, 0)
  }
  assert.deepEqual(f.http.operations, [])
  const excessiveLimit = f.service.config.limits.pageSize + 1
  for (const [name, args] of [['vc_local_files_list', { kind: 'file', path: join(f.root, 'private-original.png'), limit: excessiveLimit }], ['vc_wallpaper_experience', { limit: excessiveLimit }]] as const) {
    const { result } = await call(name, args, cropping)
    failure(result, 'invalid-input')
    if (result.isError) assert.equal(result.error.info?.name, 'CuratorError')
    assert.equal(JSON.stringify(result).includes(f.root), false)
    assert.doesNotMatch(JSON.stringify(result), /visual-service-|private-original\.png/)
  }
})

test('wallpaper arguments reject nonlocal imports and model-selected operation ids before planning', async t => {
  const { f, makeAgent, call, local } = await fixture(t)
  const agent = await makeAgent('wallpaper')
  for (const args of [{ ...local, operationId: randomUUID() }, { ...local, source: { kind: 'gallery', accountId: 'gallery', photos: [] } }]) {
    failure((await call('vc_wallpaper_start', args, agent)).result, 'INVALID_ARGS')
  }
  assert.equal(f.repository.list('asset').length, 0)
  assert.equal(f.repository.list('run').length, 0)
  assert.equal(agent.session.snapshotEvents().filter(event => event.type.startsWith('approval/')).length, 0)
})

test('bounded local file results fail with a structured error before oversized output reaches the model', async t => {
  const { f, makeAgent, call } = await fixture(t)
  const agent = await makeAgent('wallpaper')
  const directory = join(f.root, 'local-originals')
  await mkdir(directory)
  const limit = f.service.config.limits.pageSize
  await Promise.all(Array.from({ length: limit }, (_, index) => writeFile(join(directory, `${index}-${'original'.repeat(20)}.png`), f.http.image)))
  const query = { path: directory, kind: 'folder', limit }
  const full = await call('vc_local_files_list', query, agent)
  parsed(full.result)
  assert.ok(Buffer.byteLength(String(full.result.value), 'utf8') > 4096)
  f.service.config.limits.agentResultMaxBytes = 4096
  const { result } = await call('vc_local_files_list', query, agent)
  failure(result, 'RESULT_TOO_LARGE')
  if (result.isError) assert.equal(result.error.info?.name, 'CuratorError')
  assert.equal(JSON.stringify(result).includes(directory), false)
  assert.doesNotMatch(JSON.stringify(result), /visual-service-|local-originals/)
  assert.equal(f.repository.list('asset').length, 0)
})

test('the unified preset turns online auto-crop sourcing into one approved plan and then one streaming run', async t => {
  const api = new UnsplashApi({ async request() { throw new Error('The approval plan must not search before the human decision') } })
  t.mock.method(api, 'photos', async () => ({ items: [], nextCursor: null }))
  const { ctx, f, makeAgent, call } = await fixture(t, 'ask', { galleryApi: async () => api })
  const agent = await makeAgent('unified')
  let prompted = 0
  ctx.on('approval/request', async request => {
    prompted++
    assert.equal(request.agent, agent)
    assert.ok(request.displayReason?.en)
    assert.ok(request.displayReason?.zh)
    return 'allowed-once' as const
  }, { prepend: true })
  ctx.on('tools/pre-execute', async (exec, next) => exec.name === 'vc_operation_apply' ? { kind: 'allow' } : next(), { prepend: true })
  const args = { mode: 'unsplash-api', skillId: 'warm-human-life', query: 'warm street', searchMode: 'keyword', autoCrop: true }
  const plan = z.object({ planId: z.uuid(), requiresApproval: z.literal(true), kind: z.literal('sourcing-auto-start'), mode: z.literal('unified'), summary: z.json() }).parse(parsed((await call('vc_sourcing_start', args, agent)).result))
  // Planning reads the Skill and gallery configuration only; nothing is searched, imported or cropped yet.
  assert.equal(f.repository.manifests('sourcing:run:').length, 0)
  assert.equal(f.repository.list('run').length, 0)
  assert.equal(f.repository.list('asset').length, 0)
  assert.deepEqual(agent.session.snapshotEvents().filter(event => event.type.startsWith('approval/')), [])
  const { result, callId } = await call('vc_operation_apply', { planId: plan.planId }, agent)
  const started = z.object({ run: z.object({ id: z.string(), status: z.string(), autoCrop: z.literal(true), confirmedPassedCount: z.number() }) }).parse(parsed(result))
  assert.equal(started.run.id, plan.planId)
  assert.equal(started.run.autoCrop, true)
  const audit = agent.session.snapshotEvents().filter(event => event.type === 'approval/asked' || event.type === 'approval/decided')
  assert.equal(audit.length, 2)
  const [asked, decided] = audit
  assert.equal(asked?.type, 'approval/asked')
  assert.equal(decided?.type, 'approval/decided')
  if (asked?.type === 'approval/asked' && decided?.type === 'approval/decided') {
    assert.equal(asked.data.toolName, 'vc_operation_apply')
    assert.equal(asked.data.callId, callId)
    assert.match(asked.data.reason ?? '', /sourcing-auto-start/)
    assert.equal(decided.data.outcome, 'allowed-once')
  }
  assert.equal(prompted, 1)
  // The plan is consumed once: a replay cannot reach the business executor again.
  const replay = await call('vc_operation_apply', { planId: plan.planId }, agent)
  failure(replay.result, 'AGENT_PLAN_UNAVAILABLE')
  for (const deadline = performance.now() + 10_000; performance.now() < deadline;) {
    const { run } = z.object({ run: z.object({ status: z.string() }) }).parse(parsed((await call('vc_sourcing_runs', { id: plan.planId }, agent)).result))
    if (run.status !== 'running') {
      assert.equal(run.status, 'complete')
      assert.equal(f.repository.list('asset').length, 0)
      return
    }
    await setImmediate()
  }
  assert.fail('The approved auto-crop run did not settle')
})
