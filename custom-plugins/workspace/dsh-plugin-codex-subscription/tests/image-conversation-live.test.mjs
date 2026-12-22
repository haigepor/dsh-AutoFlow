import test from 'node:test'
import assert from 'node:assert/strict'
import { ConversationNodeAssembler } from '@deepseek-ai/dsh-client-ui-conversation/src/client/conversation/assembler.ts'
import { assistantDefinition } from '../../../../packages/client/ui-chat/src/client/conversation-nodes/assistant.ts'
import { toolDefinition } from '../../../../packages/client/ui-chat/src/client/conversation-nodes/tool.ts'
import { turnProcessDefinition } from '../../../../packages/client/ui-chat/src/client/conversation-nodes/turn-process.ts'
import { chatViewDefinition } from '../../../../packages/client/ui-chat/src/client/conversation-nodes/chat-snapshot-builder.ts'
import { registerHooks } from 'node:module'
import { imageConversationDefinition, imageTurnDefinition } from '../src/client/conversation.ts'

// The browser bundle registers with the shell. Node loads the same parser from its source module.
const hooks = registerHooks({ resolve(specifier, context, next) {
  if (specifier === '@deepseek-ai/dsh-client-ui-primitives/client' && context.parentURL?.endsWith('/process-recap.ts')) {
    return next('@deepseek-ai/dsh-client-ui-primitives/src/client/shell-status.ts', context)
  }
  return next(specifier, context)
} })
const { processGroupDefinition } = await import('../../../../packages/client/ui-chat/src/client/conversation-nodes/process-groups.ts')
hooks.deregister()

function conversation() {
  const definitions = [assistantDefinition, toolDefinition, turnProcessDefinition, imageTurnDefinition, imageConversationDefinition]
  const assembler = new ConversationNodeAssembler(
    { entries: () => definitions, fallbackEntry: () => undefined },
    { entries: () => [chatViewDefinition] },
    { forTarget: target => target === 'chat' ? processGroupDefinition : undefined },
  )
  assembler.replaceWindow([], false)
  assembler.activateTarget('chat')
  let seq = 0
  return {
    assembler,
    append(type, data, extra = {}) {
      assembler.append({ type: 'event', event: { seq: ++seq, time: 1_700_000_000_000 + seq, type, data, ...extra } })
      assembler.flush()
    },
    nodes: () => assembler.snapshot('chat').nodes.values(),
    groups: () => {
      const grouped = assembler.grouped('chat')
      return grouped.entries.filter(entry => entry.kind === 'group').map(entry => grouped.groupSource(entry.key).getSnapshot())
    },
  }
}

test('live generation joins its process group and stays at dispatch through subsequent tools and reasoning', () => {
  const view = conversation()
  view.append('turn/start', { turn: 1 })
  view.append('step/start', { turn: 1, step: 1 })
  view.append('assistant/live-chunk', { turn: 1, step: 1, chunk: { type: 'reasoning-delta', index: 0, text: 'Prepare an image prompt.' } })
  assert.equal(view.nodes().filter(node => node.kind === 'codex-image').length, 0)
  assert.equal(view.groups()[0].data.closed, false)
  assert.equal(view.groups()[0].data.summary.runningDetail, 'Prepare an image prompt.')
  view.append('tool/call', { turn: 1, step: 1, callId: 'skill', name: 'skill', arguments: '{"name":"imagegen"}' })
  assert.equal(view.nodes().filter(node => node.kind === 'codex-image').length, 0)
  assert.equal(view.groups()[0].data.summary.running, 'tools')
  view.append('tool/result', { turn: 1, step: 1, message: { id: 'skill-result', role: 'tool', toolCallId: 'skill',
    source: { kind: 'tool', callId: 'skill' }, content: [{ type: 'text', text: 'Skill ready.' }] } }, { surfaceOp: 'append' })
  view.append('step/end', { turn: 1, step: 1 })
  view.append('step/start', { turn: 1, step: 2 })
  view.append('assistant/live-chunk', { turn: 1, step: 2, chunk: { type: 'tool-call-delta', index: 0,
    id: 'generate', name: 'codex_image_generate', argumentsDelta: '{"prompt":"A green square"}' } })
  assert.equal(view.nodes().filter(node => node.kind === 'codex-image').length, 0, 'argument streaming is preparation, not dispatch')
  view.append('tool/call', { turn: 1, step: 2, callId: 'generate', name: 'codex_image_generate', arguments: '{"prompt":"A green square"}' })
  assert.equal(view.nodes().filter(node => node.kind === 'codex-image').length, 1)
  assert.equal(view.groups().length, 2)
  assert.equal(view.groups()[1].data.closed, false)
  assert.equal(view.groups()[1].data.summary.running, 'tools')
  assert.equal(view.groups()[0].data.closed, true)
  const image = view.nodes().find(node => node.kind === 'codex-image')
  assert.equal(image.data.live, true)
  assert.ok(view.groups()[1].members.some(member => member.key === image.key && member.groupPart === 'process-detail'))
  assert.ok(view.assembler.grouped('chat').entries.some(entry => entry.key === image.key && entry.groupPart === 'process-result'))
  view.append('tool/call', { turn: 1, step: 2, callId: 'query', name: 'codex_image_result', arguments: '{"taskId":"one"}' })
  assert.equal(view.nodes().filter(node => node.kind === 'codex-image').length, 1, 'query calls must not duplicate the card')
  assert.equal(view.groups().length, 2, 'polls stay with generation after the preceding skill')
  assert.equal(view.groups()[1].data.closed, false)
  view.append('step/end', { turn: 1, step: 2 })
  view.append('step/start', { turn: 1, step: 3 })
  view.append('assistant/live-chunk', { turn: 1, step: 3, chunk: { type: 'reasoning-delta', index: 0, text: 'Checking the saved image.' } })
  assert.equal(view.groups().length, 2)
  const currentImage = view.nodes().find(node => node.kind === 'codex-image')
  const members = view.groups()[1].members.map(member => member.key)
  const query = view.nodes().find(node => node.kind === 'tool-call' && node.id === 'query')
  assert.equal(currentImage.anchorSeq, image.anchorSeq)
  assert.ok(members.includes(query.key) && members.indexOf(image.key) < members.indexOf(query.key))
  view.append('turn/end', { turn: 1, reason: { kind: 'completed' } })
  assert.equal(view.groups()[1].data.closed, true)
  assert.equal(view.nodes().find(node => node.kind === 'codex-image').data.live, false)
})

test('a direct image call does not invent preceding reasoning', () => {
  const view = conversation()
  view.append('turn/start', { turn: 1 })
  view.append('step/start', { turn: 1, step: 1 })
  view.append('tool/call', { turn: 1, step: 1, callId: 'generate', name: 'codex_image_generate', arguments: '{"prompt":"A green square"}' })
  assert.equal(view.nodes().filter(node => node.kind === 'codex-image').length, 1)
  assert.equal(view.nodes().filter(node => node.kind === 'assistant-step').length, 0)
  assert.equal(view.groups()[0].data.closed, false)
})

test('each dispatch keeps its own disclosure and the reply remains outside the process group', () => {
  const view = conversation()
  view.append('turn/start', { turn: 1 })
  view.append('step/start', { turn: 1, step: 1 })
  for (const callId of ['first', 'second']) {
    view.append('tool/call', { turn: 1, step: 1, callId, name: 'codex_image_generate', arguments: '{"prompt":"A green square"}' })
  }
  view.append('step/end', { turn: 1, step: 1 })
  view.append('step/start', { turn: 1, step: 2 })
  view.append('assistant/live-chunk', { turn: 1, step: 2, chunk: { type: 'text-delta', index: 0, text: 'Here are the saved files.' } })
  const images = view.nodes().filter(node => node.kind === 'codex-image')
  assert.deepEqual(images.map(image => image.data.callId), ['first', 'second'])
  const imageKeys = new Set(images.map(image => image.key))
  assert.deepEqual(view.groups().map(group => group.members.filter(member => imageKeys.has(member.key)).map(member => member.key)),
    images.map(image => [image.key]))
  assert.deepEqual(view.assembler.grouped('chat').entries.filter(entry => entry.groupPart === 'process-result').map(entry => entry.key), [...imageKeys])
  assert.ok(view.assembler.grouped('chat').entries.some(entry => entry.kind === 'node' && entry.groupPart === 'response'))
})

test('interleaved image queries update the group of their original dispatch', () => {
  const view = conversation()
  view.append('turn/start', { turn: 1 })
  let step = 0
  function call(callId, taskId, operation) {
    step++
    view.append('step/start', { turn: 1, step })
    view.append('tool/call', { turn: 1, step, callId, name: 'codex_image_' + operation,
      arguments: JSON.stringify(operation === 'generate' ? { prompt: 'sample' } : { taskId }) })
    view.append('tool/result', { turn: 1, step, meta: { codexImage: { version: 1, operation, taskId,
      state: operation === 'generate' ? 'sent' : 'succeeded', createdAt: 100, deadlineAt: 1000, assets: [] } },
      message: { id: callId + '-result', role: 'tool', toolCallId: callId,
        source: { kind: 'tool', callId }, content: [{ type: 'text', text: 'Ready' }] } }, { surfaceOp: 'append' })
    view.append('step/end', { turn: 1, step })
  }
  call('first', 'a', 'generate')
  call('second', 'b', 'generate')
  call('poll-a', 'a', 'result')
  assert.deepEqual(view.groups().map(group => group.data.lastTool.callId), ['poll-a', 'second'])
  call('poll-b', 'b', 'result')
  view.append('turn/end', { turn: 1, reason: { kind: 'completed' } })
  assert.deepEqual(view.groups().map(group => [group.data.generation.callId, group.data.lastTool.callId]),
    [['first', 'poll-a'], ['second', 'poll-b']])
})
