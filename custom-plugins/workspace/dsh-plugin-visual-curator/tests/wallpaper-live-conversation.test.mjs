import assert from 'node:assert/strict'
import { test } from 'node:test'
import { MutableSessionEventSource } from '@deepseek-ai/dsh-api-session-controller/src/client/contract/events.ts'
import { ClientAssistantStream } from '@deepseek-ai/dsh-api-session-controller/src/client/sessions/assistant-stream.ts'
import { assistantDefinition } from '@deepseek-ai/dsh-client-ui-chat/src/client/conversation-nodes/assistant.ts'
import { chatViewDefinition } from '@deepseek-ai/dsh-client-ui-chat/src/client/conversation-nodes/chat-snapshot-builder.ts'
import { toolDefinition } from '@deepseek-ai/dsh-client-ui-chat/src/client/conversation-nodes/tool.ts'
import { messageDefinition } from '@deepseek-ai/dsh-client-ui-chat/src/client/conversation-nodes/message.ts'
import { ConversationNodeAssembler } from '@deepseek-ai/dsh-client-ui-conversation/src/client/conversation/assembler.ts'
import { createAssistantMessage, createUserMessage, LlmAttemptId } from '@deepseek-ai/dsh-llm'
import { SessionSeq } from '@deepseek-ai/dsh-session/types'
import { createWallpaperLiveConversation } from '../src/client/wallpaper-live-conversation.ts'
import { wallpaperRequestDefinition } from '../src/client/wallpaper-conversation.tsx'
import { wallpaperRequestMarker } from '../src/shared/wallpaper-preparation-session.ts'
import { wallpaperExecutionSessions } from '../src/client/wallpaper-execution-session.tsx'
import { wallpaperStageModelActivity } from '../src/client/wallpaper-stage-reasoning.tsx'

test('a real search session remains available before a wallpaper child exists', () => {
  const control = { value: undefined, item: undefined, preparationSession: undefined, cropTestSession: undefined }
  assert.deepEqual(wallpaperExecutionSessions(control, 'search-session'), { root: { kind: 'session', sessionId: 'search-session', interactive: true } })
  assert.equal(wallpaperExecutionSessions(control), undefined)
})

test('a native batch root takes priority over search and legacy specialist Sessions', () => {
  const control = { value: { batchSession: { sessionId: 'batch-root' }, expansionSession: { sessionId: 'legacy-expansion' } }, item: undefined, preparationSession: { sessionId: 'legacy-preparation' }, cropTestSession: undefined }
  assert.deepEqual(wallpaperExecutionSessions(control, 'search-root'), {
    root: { kind: 'session', sessionId: 'batch-root', interactive: true }, crop: { kind: 'records', role: 'crop' }, expansion: { kind: 'records', role: 'expansion' },
  })
})

test('model-free source inspection opens saved and live records on the crop tab while retaining the main conversation', () => {
  const control = { value: { inspectionSession: { sessionId: 'inspection-parent' } }, item: { imageVersionId: 'image', originalId: 'original', attempts: [{ canvasId: 'canvas' }] }, preparationSession: undefined, cropTestSession: undefined }
  const crop = { kind: 'records', role: 'crop' }
  const expansion = { kind: 'records', role: 'expansion' }
  assert.deepEqual(wallpaperExecutionSessions(control), { root: { kind: 'records', role: 'root' }, crop, expansion })
  const search = wallpaperExecutionSessions(control, 'search-session')
  assert.deepEqual(search, { root: { kind: 'session', sessionId: 'search-session', interactive: true }, crop, expansion })
  assert.equal(Object.hasOwn(search.crop, 'requestId'), false)
  assert.equal(Object.hasOwn(search.crop, 'turn'), false)
  control.cropTestSession = { sessionId: 'crop-test-session' }
  assert.deepEqual(wallpaperExecutionSessions(control, 'search-session'), { root: { kind: 'session', sessionId: 'crop-test-session', interactive: false }, crop })
  control.cropTestSession = undefined
  control.value.expansionSession = { sessionId: 'expansion-session' }
  control.item.cropTest = { requestId: 'saved-expansion-request', turn: 3 }
  const legacyRoot = { kind: 'session', sessionId: 'expansion-session', interactive: false }
  const nativeExpansion = { kind: 'session', sessionId: 'expansion-session', interactive: false }
  assert.deepEqual(wallpaperExecutionSessions(control, 'search-session'), { root: legacyRoot, crop, expansion: nativeExpansion })
  delete control.value.inspectionSession
  assert.deepEqual(wallpaperExecutionSessions(control, 'search-session'), { root: legacyRoot, crop, expansion: nativeExpansion })
  delete control.value.expansionSession
  assert.deepEqual(wallpaperExecutionSessions(control, 'search-session'), { root: { kind: 'session', sessionId: 'search-session', interactive: true }, crop: { kind: 'records', role: 'crop' }, expansion })
  control.cropTestSession = { sessionId: 'crop-native-session' }
  assert.deepEqual(wallpaperExecutionSessions(control), { root: { kind: 'session', sessionId: 'crop-native-session', interactive: false }, crop: { kind: 'session', sessionId: 'crop-native-session', interactive: false } })
})

const parent = 'lead'
const child = 'specialist'
const attemptId = LlmAttemptId('assistant-attempt')
const preparationId = 'vc-prepare:run:image:1:edges:2'

function eventSource(getSnapshot) {
  const listeners = new Set()
  return {
    getSnapshot,
    subscribe(listener) {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
    publish() { for (const listener of listeners) listener() },
  }
}

function harness(sessionId, input) {
  const unused = () => { throw new Error('Unexpected mutation or unrelated Session read') }
  const binding = {
    sessionId,
    eventSource: new MutableSessionEventSource(),
    get ctx() { return unused() },
    session: {
      sessionId, projections: { faceOf: unused }, beginSubmission: unused, prompt: unused, readAttachment: unused,
      updateQueue: unused, cancel: unused, rename: unused, regenerateTitle: unused,
      loadOlder: unused, consumeOlder: unused, loadThrough: unused, command: unused, subscribe: unused,
      getSnapshot: () => ({
        sessionId, running: true, pendingSubmissions: [], subagent: null, removed: false, openState: 'open', openError: null,
        hasMore: false, historyWasPartial: false, loadingOlder: false, historyLoadStatus: 'idle', promptError: null,
        blank: false, lastAgentError: null, promptAttempted: true, awaitingFirstTurn: false,
      }),
    },
  }
  const assembler = new ConversationNodeAssembler(
    { entries: () => [assistantDefinition, messageDefinition, wallpaperRequestDefinition, toolDefinition], fallbackEntry: () => undefined },
    { entries: () => [chatViewDefinition] },
  )
  const stream = new ClientAssistantStream()
  assembler.replaceWindow(stream.replace([
    { type: 'event', event: { type: 'turn/start', seq: SessionSeq(1), time: 100, data: { turn: 1 } } },
    { type: 'event', event: { type: 'step/start', seq: SessionSeq(2), time: 200, data: { turn: 1, step: 1 } } },
    { type: 'event', event: { type: 'user/message', seq: SessionSeq(3), time: 300, surfaceOp: 'append', data: input } },
  ]), false)
  assembler.activateTarget('chat')
  assembler.flush()
  stream.acceptFrame({ type: 'start', attemptId, revision: 1, startedAfterSeq: SessionSeq(3), turn: 1, step: 1 })
  const openTurn = eventSource(() => assembler.openTurn())
  const chat = eventSource(() => assembler.get('chat'))
  let catalog = { ids: [], byId: {}, phase: 'ready', projectionsBySession: {} }
  const list = eventSource(() => catalog)
  const retained = []
  let releases = 0
  function release() { releases++ }
  const adapter = createWallpaperLiveConversation({ list, retain: (target, { source }) => {
    retained.push({ target, source })
    return { sessionId, binding, ready: Promise.resolve(binding), release, [Symbol.dispose]: release }
  } }, { binding: () => ({ openTurn, target: () => chat }) })
  let index = 0
  return {
    adapter, retained, releases: () => releases,
    list(next) { catalog = next; list.publish() },
    stream(text) {
      const decoded = stream.acceptFrame({ type: 'chunk', attemptId, revision: index + 2, index, time: 400 + index++,
        chunk: { type: 'reasoning-delta', index: 0, text } })
      assert.equal(decoded?.type, 'transient')
      if (decoded?.type !== 'transient') throw new Error('Expected native assistant update')
      assembler.append(decoded.entry)
      assembler.flush()
      chat.publish()
    },
    settle() {
      const message = createAssistantMessage({ source: { provider: 'fixture', model: 'fixture' }, content: [
        { type: 'text', text: 'Tool execution follows.' },
      ] })
      stream.acceptDurable({ type: 'event', event: { type: 'assistant/message', seq: SessionSeq(4), time: 500,
        surfaceOp: 'append', data: { turn: 1, step: 1, stream: [], message } } })
      const decoded = stream.acceptFrame({ type: 'end', attemptId, revision: index + 2, index,
        outcome: { kind: 'committed', eventType: 'assistant/message', seq: 4 } })
      if (decoded?.type !== 'publish') throw new Error('Expected native settlement')
      assembler.append(decoded.entry)
      assembler.flush()
      chat.publish()
    },
    tool() {
      assembler.append({ type: 'event', event: { type: 'tool/call', seq: SessionSeq(5), time: 600, surfaceOp: 'append',
        data: { turn: 1, step: 1, callId: 'read-image', name: 'visual_image_read', arguments: '{}' } } })
      assembler.flush()
      chat.publish()
    },
    nextStep() {
      assembler.append({ type: 'event', event: { type: 'step/end', seq: SessionSeq(5), time: 600, data: { turn: 1, step: 1 } } })
      assembler.append({ type: 'event', event: { type: 'step/start', seq: SessionSeq(6), time: 700, data: { turn: 1, step: 2 } } })
      assembler.flush()
      chat.publish()
    },
    retry() {
      assembler.append({ type: 'event', event: { type: 'llm/retry', seq: SessionSeq(4), time: 500, data: {
        retryId: 'transient-retry', turn: 1, step: 1, provider: 'fixture', mode: 'normal', policyKey: 'fixture-normal',
        retry: 1, maxRetries: 2, delayMs: 10, failure: { code: 'TRANSPORT', message: 'Temporary failure' },
      } } })
      assembler.flush()
      chat.publish()
    },
    close() {
      assembler.append({ type: 'event', event: {
        type: 'turn/end', seq: SessionSeq(7), time: 800, data: { turn: 1, reason: { kind: 'completed' } },
      } })
      assembler.flush()
      openTurn.publish()
      chat.publish()
    },
  }
}

test('the first preparation request waits for the real specialist and reads displayable native stream blocks', async () => {
  const fixture = harness(child, createUserMessage({ source: { kind: 'agent-message', form: 'relay', senderSessionId: parent }, content: [
    { type: 'text', text: 'Agent Lead sent a message: ' },
    { type: 'text', text: wallpaperRequestMarker + preparationId },
    { type: 'text', text: 'Check the edge.' },
    { type: 'image', attachment: { attachmentId: 'image', bytes: 7, mediaType: 'image/png', width: 3, height: 5 } },
  ] }))
  const values = []
  const stop = fixture.adapter.watch({ kind: 'preparation', parentSessionId: parent, sessionId: child, requestId: preparationId }, value => { values.push(value) })
  const stopOther = fixture.adapter.watch({ kind: 'preparation', parentSessionId: parent, sessionId: child,
    requestId: 'vc-prepare:run:other:1:edges:2' }, value => { assert.equal(value, undefined) })
  assert.deepEqual(fixture.retained, [])
  fixture.list({ ids: [], byId: {}, phase: 'ready', projectionsBySession: {
    [parent]: { state: 'ready', error: null, values: { subagentCatalog: [{ id: child, createdAt: 300, mode: 'continuable', label: 'Crop' }] } },
  } })
  await Promise.resolve()
  assert.deepEqual(fixture.retained[0], { source: 'visualCuratorCanvas', target: { childSessionId: child, parentSessionId: parent, mode: 'unknown' } })
  fixture.stream('<signa')
  assert.ok(values.every(value => !value?.text))
  assert.equal(values.at(-1)?.startedAt, 100)
  fixture.stream('ture>provider metadata</signature>\n\nChecking the crop edge')
  fixture.stream(' and its safe margin.')
  assert.deepEqual(values.slice(-2), [{ text: 'Checking the crop edge', streaming: true, startedAt: 100 },
    { text: 'Checking the crop edge and its safe margin.', streaming: true, startedAt: 100 }])
  fixture.settle()
  assert.deepEqual(values.at(-1), { text: 'Checking the crop edge and its safe margin.', response: 'Tool execution follows.', streaming: false, startedAt: 100 })
  fixture.nextStep()
  assert.deepEqual(values.at(-1), { text: '', streaming: false, startedAt: 100 })
  fixture.close()
  assert.equal(values.at(-1), undefined)
  stop()
  stopOther()
  assert.equal(fixture.releases(), 2)
})

test('ordinary native requests match the exact RPC ID and unsubscribe without affecting the turn', async () => {
  const fixture = harness(parent, createUserMessage({ source: { kind: 'user', rpcId: 'native-request:one' },
    content: [{ type: 'text', text: 'Check the original.' }] }))
  fixture.list({ ids: [parent], byId: { [parent]: { id: parent, displayTitle: 'Lead', running: true,
    retainedBy: {}, blank: false, updatedAt: 100 } }, phase: 'ready', projectionsBySession: {} })
  const values = []
  const stop = fixture.adapter.watch({ kind: 'native', sessionId: parent, requestId: 'native-request:one' }, value => { values.push(value) })
  const stopOther = fixture.adapter.watch({ kind: 'native', sessionId: parent, requestId: 'native-request' }, value => { assert.equal(value, undefined) })
  await Promise.resolve()
  fixture.stream('Reading source pixels.')
  stop()
  fixture.stream(' Checking the crop.')
  assert.deepEqual(values.filter(value => value?.text), [{ text: 'Reading source pixels.', streaming: true, startedAt: 100 }])
  stopOther()
  assert.equal(fixture.releases(), 2)
})

test('an isolated native batch child follows its real parent and stream without inventing an RPC id', async () => {
  const item = { imageVersionId: 'source-image', status: 'planning', attempts: [] }
  const activity = wallpaperStageModelActivity({ status: 'running', batchSession: { sessionId: parent },
    liveModel: { [item.imageVersionId]: { stage: 'planning', requestId: 'frozen-pixel-task', source: { kind: 'native', sessionId: child } } } }, item, 'planning')
  assert.deepEqual(activity.source.request, { kind: 'native-session', sessionId: child, parentSessionId: parent, requestId: 'frozen-pixel-task' })
  const fixture = harness(child, createUserMessage({ source: { kind: 'user' }, content: [{ type: 'text', text: 'Claim and execute the assigned pixel task.' }] }))
  fixture.list({ ids: [child], byId: { [child]: { id: child, parentId: parent, displayTitle: 'Pixel worker', running: true,
    retainedBy: {}, blank: false, updatedAt: 100 } }, phase: 'ready', projectionsBySession: {} })
  const values = []
  const stop = fixture.adapter.watch(activity.source.request, value => values.push(value))
  const stopLegacy = fixture.adapter.watch({ kind: 'native', sessionId: child, parentSessionId: parent, requestId: 'unrelated-rpc' }, value => assert.equal(value, undefined))
  await Promise.resolve()
  assert.deepEqual(fixture.retained[0].target, { childSessionId: child, parentSessionId: parent, mode: 'unknown' })
  fixture.stream('Following the actual claimed task stream.')
  assert.equal(values.at(-1)?.text, 'Following the actual claimed task stream.')
  fixture.settle()
  fixture.tool()
  assert.deepEqual(values.at(-1)?.tools, [{ name: 'visual_image_read', preparing: false, status: 'running', arguments: '{}' }])
  assert.equal(values.at(-1)?.response, 'Tool execution follows.')
  stop(); stopLegacy()
  assert.equal(fixture.releases(), 2)
})

test('a native retry clears the failed attempt reasoning within the same step', async () => {
  const fixture = harness(parent, createUserMessage({ source: { kind: 'user', rpcId: 'request' }, content: [
    { type: 'text', text: 'Check the original.' },
  ] }))
  fixture.list({ ids: [parent], byId: { [parent]: { id: parent, displayTitle: 'Lead', running: true,
    retainedBy: {}, blank: false, updatedAt: 100 } }, phase: 'ready', projectionsBySession: {} })
  const values = []
  const stop = fixture.adapter.watch({ kind: 'native', sessionId: parent, requestId: 'request' }, value => { values.push(value) })
  await Promise.resolve()
  fixture.stream('First attempt.')
  fixture.retry()
  assert.deepEqual(values.slice(-2), [{ text: 'First attempt.', streaming: true, startedAt: 100 }, { text: '', streaming: true, startedAt: 100 }])
  stop()
})

test('a reused native worker locates its relay task and exposes real model text without reasoning', async () => {
  const fixture = harness(child, createUserMessage({ source: { kind: 'agent-message', form: 'relay', senderSessionId: parent },
    content: [{ type: 'text', text: 'Claim taskId=frozen-task-two and inspect its current pixels.' }] }))
  fixture.list({ ids: [child], byId: { [child]: { id: child, parentId: parent, displayTitle: 'Reused worker', running: true,
    retainedBy: {}, blank: false, updatedAt: 100 } }, phase: 'ready', projectionsBySession: {} })
  const values = []
  const stop = fixture.adapter.watch({ kind: 'native-session', sessionId: child, parentSessionId: parent, requestId: 'frozen-task-two' }, value => values.push(value))
  const stopOther = fixture.adapter.watch({ kind: 'native-session', sessionId: child, parentSessionId: parent, requestId: 'unrelated-task' }, value => assert.equal(value, undefined))
  await Promise.resolve()
  fixture.settle()
  assert.equal(values.at(-1)?.response, 'Tool execution follows.')
  assert.equal(values.at(-1)?.text, '')
  fixture.tool()
  assert.equal(values.at(-1)?.tools[0].status, 'running')
  stop(); stopOther()
})

test('the canvas reports an actual native tool while the settled model step waits for its result', async () => {
  const fixture = harness(parent, createUserMessage({ source: { kind: 'user', rpcId: 'tool-request' }, content: [{ type: 'text', text: 'Read the image.' }] }))
  fixture.list({ ids: [parent], byId: { [parent]: { id: parent, displayTitle: 'Lead', running: true,
    retainedBy: {}, blank: false, updatedAt: 100 } }, phase: 'ready', projectionsBySession: {} })
  const values = []
  const stop = fixture.adapter.watch({ kind: 'native', sessionId: parent, requestId: 'tool-request' }, value => values.push(value))
  await Promise.resolve()
  fixture.stream('Reading the actual image.')
  assert.equal(values.at(-1).tools, undefined)
  fixture.settle()
  fixture.tool()
  assert.deepEqual(values.at(-1).tools, [{ name: 'visual_image_read', preparing: false, status: 'running', arguments: '{}' }])
  assert.equal(values.at(-1).streaming, false)
  fixture.close()
  assert.equal(values.at(-1), undefined)
  stop()
})
