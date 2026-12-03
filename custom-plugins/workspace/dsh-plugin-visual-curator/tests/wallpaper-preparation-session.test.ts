import { hostSessions } from './helpers/host-sessions.ts'
/** Real native dispatch, role tools, image admission, and cold receipt replay. */
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { setImmediate as nextEventLoop } from 'node:timers/promises'
import { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import Loader from '@deepseek-ai/cordis-plugin-loader'
import DefaultModel from '@deepseek-ai/dsh-agent-default-model'
import { mountAgentLoopTestDependencies, mountAgentLoopTestHarness } from '@deepseek-ai/dsh-agent-loop-testkit'
import AgentPresets from '@deepseek-ai/dsh-agent-preset-registry'
import { TypertGatewayService } from '@deepseek-ai/dsh-api-gateway'
import RemoteAccess from '@deepseek-ai/dsh-api-remote-access'
import SessionController from '@deepseek-ai/dsh-api-session-controller'
import Attachments from '@deepseek-ai/dsh-attachment-local'
import { brandString } from '@deepseek-ai/dsh-brand'
import * as Connection from '@deepseek-ai/dsh-client-connection'
import FileUploads from '@deepseek-ai/dsh-client-file-upload'
import Commands from '@deepseek-ai/dsh-commands'
import * as ImageOffload from '@deepseek-ai/dsh-compaction-image-offload'
import Credentials from '@deepseek-ai/dsh-credentials-local'
import { LlmAdapter, type GenerateOptions, type StreamChunk } from '@deepseek-ai/dsh-llm'
import { type ToolCallId } from '@deepseek-ai/dsh-llm/types'
import type { SessionId } from '@deepseek-ai/dsh-session'
import * as Persistence from '@deepseek-ai/dsh-session-persistence-jsonl'
import SessionQuery from '@deepseek-ai/dsh-session-query-sqlite'
import SessionTitles from '@deepseek-ai/dsh-session-title'
import Skills from '@deepseek-ai/dsh-skill'
import Storage from '@deepseek-ai/dsh-storage'
import * as Domains from '@deepseek-ai/dsh-storage-domain'
import * as JsonStorage from '@deepseek-ai/dsh-storage-json'
import Subagents from '@deepseek-ai/dsh-subagent'
import * as Spawn from '@deepseek-ai/dsh-subagent-spawn-in-process'
import Typert from '@deepseek-ai/dsh-typert-registry'
import WorkspaceRegistry from '@deepseek-ai/dsh-workspace'
import sharp from 'sharp'
import { createWallpaperPreparationSessions, type WallpaperPreparationRequest } from '../src/host/native-wallpaper-preparation-session.ts'
import { wallpaperRequestId } from '../src/host/wallpaper-preparation-session-state.ts'
import { wallpaperPreparationRoleSkillsV2, wallpaperPreparationExpansionSkillV3 } from '../src/shared/wallpaper-preparation-role-skills.ts'
import {
  wallpaperDispatchTool, wallpaperEvidenceTool, wallpaperNativeReceiptSchema, wallpaperRequestMarker, WALLPAPER_PREPARATION_PRESET,
} from '../src/shared/wallpaper-preparation-session.ts'

const observation = {
  mode: 'single', subject: 'dog', evidence: 'visible silhouette', sourceMedium: 'photograph', uncertainties: [],
  objectRoles: [{
    entityId: 'dog', name: 'dog', role: 'primary', safetyClass: 'general', rect: { x: 0.4, y: 0.4, width: 0.2, height: 0.2 },
    evidence: 'complete visible outline', sourceIntent: { framing: 'whole', visibility: 'visible', preserve: ['outline'], relationships: [] },
  }],
}
const edges = { findings: [{ id: 'original-left', result: 'clear' }], summary: 'Background at the left edge.' }
const expansion = {
  backgroundBrief: { version: 'background-only-v1', setting: 'meadow', light: 'soft', palette: 'green', texture: 'grass', perspective: 'level' },
  summary: 'Extend grass around the protected outline.',
}

for (const mode of ['legacy', 'unified'] as const) test(`native preparation runs ${mode} crop and expansion and replays saved evidence across restart`, { timeout: 30_000 }, async () => {
  const directory = await mkdtemp(join(tmpdir(), 'curator-native-wallpaper-'))
  const calls: { name: string; requestId: string; model: string; imageCount: number; roleSkill: boolean }[] = []
  const started = Promise.withResolvers<void>()
  const cancellationEntered = Promise.withResolvers<Agent>(), cancellationAborted = Promise.withResolvers<void>(), finishCancellation = Promise.withResolvers<void>()
  let interruptFirstAttempt = true
  let mounted: Context | undefined
  class Adapter extends LlmAdapter {
    override async resolveModel(provider: string, id: string) {
      return { provider, id, name: id, inputModalities: ['image' as const], context: { contextWindow: 100000 } }
    }
    override async listModels(provider: string) { return [await this.resolveModel(provider, 'vision')] }

    async *stream(options: GenerateOptions): AsyncGenerator<StreamChunk> {
      assert.ok(calls.length < 12, 'Native workflow should settle after one tool call per role and request.')
      const tool = options.tools?.[0]
      assert.ok(tool)
      assert.equal(options.tools?.length, 1)
      const text = options.messages.flatMap(message => message.content).filter(part => part.type === 'text').map(part => part.text)
      const requestId = text.findLast(value => value.startsWith(wallpaperRequestMarker))?.slice(wallpaperRequestMarker.length)
      assert.ok(requestId)
      const stage = requestId === 'observe' ? 'observation' : requestId === 'expand' ? 'expansion' : 'edges'
      const proposal = stage === 'observation' ? observation : stage === 'edges' ? edges : expansion
      if (mode === 'unified') {
        assert.ok(text.some(value => value.includes('<skill_content name="visual-wallpaper-preparation-') && value.includes('-v2">')))
        if (requestId === 'expand' && tool.name === wallpaperEvidenceTool) assert.ok(text.some(value => value.includes('Frozen expansion role snapshot')))
      }
      calls.push({
        name: tool.name, requestId, model: options.model,
        imageCount: options.messages.flatMap(message => message.content).filter(part => part.type === 'image' && part.offloaded !== true).length,
        roleSkill: text.some(value => value.includes('Frozen fixture skill')),
      })
      if (tool.name === wallpaperEvidenceTool && requestId === 'pause' && interruptFirstAttempt) {
        interruptFirstAttempt = false
        const signal = options.signal
        assert.ok(signal)
        started.resolve()
        if (!signal.aborted) await new Promise<void>(resolve => signal.addEventListener('abort', () => resolve(), { once: true }))
        yield { type: 'finish', reason: { kind: 'stop' } }
        return
      }
      yield {
        type: 'tool-call-delta', index: 0, id: brandString<ToolCallId>(`test-${calls.length}`), name: tool.name,
        argumentsDelta: JSON.stringify(tool.name === wallpaperDispatchTool ? { requestId } : { requestId, stage, proposal }),
      }
      yield { type: 'finish', reason: { kind: 'tool-calls' } }
    }
  }

  async function mount() {
    const owner = new Context()
    mounted = owner
    owner.baseUrl = new URL('../', import.meta.url).href
    await owner.plugin(Loader)
    await mountAgentLoopTestDependencies(owner, { workingDirectory: true })
    await mountAgentLoopTestHarness(owner)
    await owner.plugin(ImageOffload)
    await owner.plugin(DefaultModel, { provider: 'fixture', model: 'vision' })
    await owner.plugin(AgentPresets, { default: 'standard' })
    await owner.effect(async () => owner.agentPresets.register({ id: 'standard', plugins: [] }))
    await owner.plugin(Typert)
    await owner.plugin(Storage)
    await owner.plugin(JsonStorage, { root: join(directory, 'storage') })
    await owner.plugin(Domains, { backend: 'json' })
    await owner.plugin(Persistence, { root: join(directory, 'sessions'), compression: 'none' })
    await owner.plugin(Credentials, { dshHome: directory, watch: false })
    await owner.plugin(Connection)
    await owner.plugin(Commands)
    await owner.plugin(Attachments, { dshHome: directory })
    await owner.plugin(FileUploads)
    await owner.plugin(WorkspaceRegistry)
    await owner.plugin(SessionQuery, { path: ':memory:', openAt: 'never' })
    await owner.plugin(Skills)
    await owner.plugin(SessionTitles, { fallbackMaxWords: 8, fallbackMaxBytes: 70, maxTitleBytes: 140 })
    await owner.plugin(Subagents)
    await owner.plugin(Spawn)
    await owner.plugin(RemoteAccess)
    await owner.plugin(TypertGatewayService)
    await owner.plugin(SessionController, { nativeOpen: false }).await()
    owner.effect(() => owner.llm.registerAdapter(['fixture'], new Adapter()))
    const sessions = await createWallpaperPreparationSessions(owner)
    assert.ok(sessions)
    return { owner, sessions }
  }

  try {
    const initial = await mount()
    const workspace = await initial.owner.workspaceRegistry.create(directory)
    const signal = AbortSignal.timeout(25_000)
    const selected = await initial.sessions.preflight({ workspaceId: workspace.id }, { backend: 'native', model: 'vision', provider: 'fixture' }, signal)
    const cropSessionId = randomUUID()
    const binding = {
      ...selected, sessionId: randomUUID(), cropSessionId, expansionSessionId: mode === 'unified' ? cropSessionId : randomUUID(), title: 'Wallpaper fixture',
    }
    await initial.sessions.ensure(binding, signal)
    const image = await sharp({ create: { width: 12, height: 12, channels: 3, background: '#dddddd' } }).png().toBuffer()
    const request = (requestId: string, stage: WallpaperPreparationRequest['stage']): WallpaperPreparationRequest => ({
      requestId, stage, prompt: 'Inspect the attached fixture.', skill: 'Frozen fixture skill',
      ...(mode === 'unified' ? { roleSkills: { ...wallpaperPreparationRoleSkillsV2, expansion: { ...wallpaperPreparationExpansionSkillV3, content: 'Frozen expansion role snapshot' } } } : {}),
      images: [{ name: 'original.png', mime: 'image/png', bytes: image }],
    })
    const observed = await initial.sessions.ask(binding, request('observe', 'observation'), signal)
    const checked = await initial.sessions.ask(binding, request('check', 'edges'), signal)
    assert.deepEqual(observed.proposal, observation)
    assert.deepEqual(checked.proposal, edges)
    assert.equal(observed.childSessionId, binding.cropSessionId)
    assert.equal(checked.childSessionId, binding.cropSessionId)
    assert.equal(checked.turn, observed.turn + 1)
    const interruption = new AbortController()
    const paused = initial.sessions.ask(binding, request('pause', 'edges'), AbortSignal.any([signal, interruption.signal]))
    await started.promise
    const rejected = assert.rejects(paused, { name: 'AbortError' })
    interruption.abort()
    await rejected
    await initial.owner.fiber.dispose()

    const restarted = await mount()
    await restarted.sessions.ensure(binding, signal)
    assert.deepEqual(await restarted.sessions.ask(binding, request('check', 'edges'), signal), checked)
    const resumed = await restarted.sessions.ask(binding, request('pause', 'edges'), signal)
    assert.deepEqual(resumed.proposal, edges)
    assert.equal(resumed.childSessionId, binding.cropSessionId)
    const expanded = await restarted.sessions.ask(binding, request('expand', 'expansion'), signal)
    assert.deepEqual(expanded.proposal, expansion)
    assert.equal(expanded.childSessionId, binding.expansionSessionId)
    const root = brandString<SessionId>(binding.sessionId)
    const listed = await restarted.owner.sessionController.list({}, signal)
    const rootRow = listed.items.find(item => item.sessionId === root)
    assert.equal(rootRow?.projections?.values.agentPreset, WALLPAPER_PREPARATION_PRESET)
    assert.equal(rootRow?.projections?.values.title, binding.title)
    const descendants = await restarted.owner.subagents.listDescendants(root, signal)
    assert.deepEqual(descendants.map(entry => entry.id), mode === 'unified' ? [cropSessionId] : [cropSessionId, binding.expansionSessionId])
    assert.deepEqual(calls.map(call => [call.requestId, call.name, call.imageCount]),
      ['observe', 'check', 'pause', 'pause', 'expand'].flatMap(requestId => [
        [requestId, wallpaperDispatchTool, 0], [requestId, wallpaperEvidenceTool, 1],
      ]))
    assert.ok(calls.every(call => call.model === 'vision' && call.roleSkill))

    const roleIds = mode === 'unified' ? { lead: binding.sessionId, specialist: cropSessionId }
      : { lead: binding.sessionId, crop: cropSessionId, expansion: binding.expansionSessionId }
    const recorded = await Promise.all(Object.entries(roleIds).map(async ([role, id]) => {
      using session = await restarted.owner.sessionQuery.observeSession(brandString<SessionId>(id), { signal })
      let requestId: string | undefined
      const events: unknown[] = []
      for (const event of session.events) {
        if (event.type === 'turn/start') requestId = undefined
        if (event.type === 'user/message') {
          const marker = wallpaperRequestId(event.data)
          if (marker) {
            requestId = marker
            if (marker === 'check' || marker === 'expand') events.push({
              request: marker, source: event.data.source.kind,
              images: event.data.content.flatMap(part => part.type === 'image'
                ? [[part.attachment.name, part.attachment.mediaType, part.attachment.width, part.attachment.height]]
                : []),
            })
          }
          if ((requestId === 'check' || requestId === 'expand') && event.data.source.kind === 'skill-invocation') {
            events.push({
              skill: event.data.source.name,
              frozen: event.data.content.some(part => part.type === 'text' && part.text.includes('Frozen fixture skill')),
            })
          }
        }
        if (requestId !== 'check' && requestId !== 'expand') continue
        if (event.type === 'tool/call') events.push({ tool: event.data.name })
        if (event.type === 'tool/result') {
          const receipt = wallpaperNativeReceiptSchema.parse(event.data.meta)
          events.push({ saved: receipt.requestId, specialist: Object.entries(roleIds).find(([, sessionId]) => sessionId === receipt.childSessionId)?.[0], turn: receipt.turn })
        }
      }
      return { role, title: session.projections?.values.title, preset: session.header.agentPreset, events }
    }))
    const snapshot = mode === 'unified' ? 'wallpaper-preparation-unified-native.json' : 'wallpaper-preparation-native.json'
    const expected: unknown = JSON.parse(await readFile(new URL(`expected/${snapshot}`, import.meta.url), 'utf8'))
    assert.deepEqual(recorded, expected)
    const stopCancellationProbe = restarted.owner.on('agent/turn-stopping', async ({ agent, signal }) => {
      if (agent.id !== cropSessionId) return
      cancellationEntered.resolve(agent)
      if (!signal.aborted) await new Promise<void>(resolve => signal.addEventListener('abort', () => resolve(), { once: true }))
      cancellationAborted.resolve()
      await finishCancellation.promise
    })
    try {
      const pending = restarted.sessions.ask(binding, request('cancel', 'edges'), signal)
      const rejected = assert.rejects(pending, error => error instanceof Error)
      const specialist = await cancellationEntered.promise, lead = restarted.owner.agents.get(root)
      assert.ok(lead)
      let cancellationDone = false
      const cancellation = restarted.sessions.cancel(binding).then(() => { cancellationDone = true })
      await cancellationAborted.promise
      assert.equal(await hostSessions(restarted.owner.sessions).flush(lead.session), true)
      await nextEventLoop()
      assert.equal(cancellationDone, false, 'Flushing the Lead does not settle its active specialist')
      assert.notEqual(specialist.status, 'idle')
      finishCancellation.resolve()
      await cancellation
      await rejected
      assert.equal(lead.status, 'idle')
      assert.equal(specialist.status, 'idle')
    } finally { finishCancellation.resolve(); stopCancellationProbe() }
  } finally {
    finishCancellation.resolve()
    await mounted?.fiber.dispose()
    await rm(directory, { recursive: true, force: true })
  }
})
