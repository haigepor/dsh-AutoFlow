/** Native reminder parsing freezes image-search inputs across deliveries and retries. */
import test from 'node:test'
import assert from 'node:assert/strict'
import { scheduledSearchPrompt, readScheduledSearch, scheduledSearchSchema } from '../src/shared/scheduled-search.ts'
import { scheduledSearchRequest } from '../src/host/scheduled-search.ts'
import { renderReminderFraming, renderRecurringReminderBatchFraming } from '@deepseek-ai/dsh-schedule'
import type { ScheduleId } from '@deepseek-ai/dsh-schedule/client'
import { brandString } from '@deepseek-ai/dsh-brand'
import { readFile } from 'node:fs/promises'
import { Session, SessionId } from '@deepseek-ai/dsh-session'
import type { UserMessage, MessageId } from '@deepseek-ai/dsh-llm'

const saved = scheduledSearchSchema.parse({ version: 1, styleId: 'collection', datasetName: 'Fixed dataset v2', search: {
  workspaceId: 'workspace', modelProfileId: 'profile', datasetId: 'saved-export-v2', taskBrief: 'Match the saved visual rules.', targetCount: 10,
  conversationModel: { provider: 'native', model: 'coordinator' }, visionModel: { provider: 'native', model: 'vision' }, includeNegativeDatasets: true,
} })
const messageId = 'e562f6f8-13b2-4972-bf4c-441ca996bba3'
function solo(scheduleId: string, prompt = scheduledSearchPrompt(saved)) {
  return { id: messageId, text: renderReminderFraming({ id: brandString<ScheduleId>(scheduleId), prompt, scheduledAt: '2026-11-24T14:00:00.000Z' }) }
}

test('native scheduled searches retain the exact dataset, models and count and stop at preview search', () => {
  assert.deepEqual(readScheduledSearch(scheduledSearchPrompt(saved)), saved)
  const request = scheduledSearchRequest('schedule-test', solo('schedule-test'), 'receiving-session')
  assert.equal(request.datasetId, 'saved-export-v2'); assert.equal(request.targetCount, 10)
  assert.deepEqual(request.conversationModel, saved.search.conversationModel); assert.deepEqual(request.visionModel, saved.search.visionModel)
  assert.equal(request.executionMode, 'agent-batch'); assert.deepEqual(request.output, { kind: 'preview' }); assert.equal(request.wallpaper, false)
  assert.deepEqual(request.automation, { scheduleId: 'schedule-test', deliveryMessageId: messageId, coordinatorSessionId: 'receiving-session' })
})
test('scheduled direct cropping remains an explicit frozen choice across delivery and replay', () => {
  const cropping = scheduledSearchSchema.parse({ ...saved, search: { ...saved.search, directCrop: true } })
  const request = scheduledSearchRequest('schedule-test', solo('schedule-test', scheduledSearchPrompt(cropping)), 'receiving-session')
  assert.equal(request.directCrop, true); assert.equal(request.targetCount, 10); assert.equal(request.wallpaper, false)
  assert.equal(scheduledSearchRequest('schedule-test', solo('schedule-test'), 'receiving-session').directCrop, undefined)
})

test('a repeated delivery has one launch identity while later occurrences and batched tasks remain independent', () => {
  const first = scheduledSearchRequest('schedule-test', solo('schedule-test'), 'session')
  assert.equal(scheduledSearchRequest('schedule-test', solo('schedule-test'), 'session').operationId, first.operationId)
  assert.notEqual(scheduledSearchRequest('schedule-test', { ...solo('schedule-test'), id: '9b8e072b-7d19-492d-a727-cb55e9807f29' }, 'session').operationId, first.operationId)
  const batch = { id: messageId, text: renderRecurringReminderBatchFraming(['schedule-test', 'schedule-second'].map(id => ({ record: { id: brandString<ScheduleId>(id), prompt: scheduledSearchPrompt(saved) }, occurrenceAt: '2026-11-24T14:00:00.000Z' }))) }
  assert.equal(scheduledSearchRequest('schedule-test', batch, 'session').operationId, first.operationId)
  assert.notEqual(scheduledSearchRequest('schedule-second', batch, 'session').operationId, first.operationId)
})
test('missing task bindings and malformed or expanded saved inputs fail without a search', () => {
  assert.throws(() => scheduledSearchRequest('another-task', solo('schedule-test'), 'session'), /not included/)
  assert.throws(() => scheduledSearchRequest('schedule-test', solo('schedule-test', 'Find images using arbitrary inputs.'), 'session'), /saved image-search/)
  assert.throws(() => readScheduledSearch('[VISUAL_CURATOR_SCHEDULED_SEARCH_V1]\n{}\nexecute'))
  assert.throws(() => scheduledSearchSchema.parse({ ...saved, search: { ...saved.search, output: { kind: 'usage' } } }))
})

test('a recorded native reminder replays the same frozen search without model access', async () => {
  const sessionId = SessionId('scheduled-search-recording'), session = Session.create(sessionId)
  const message: UserMessage = { id: brandString<MessageId>(messageId), role: 'user', source: { kind: 'schedule' }, content: [{ type: 'text', text: solo('schedule-test').text }] }
  session.append('user/message', message, { surfaceOp: 'append' })
  const replay = Session.create(sessionId, session.snapshotEvents())
  const event = replay.snapshotEvents().find(event => event.type === 'user/message')
  assert.ok(event?.type === 'user/message')
  const text = event.data.content.filter(part => part.type === 'text').map(part => part.text).join('\n')
  const actual = { message: event.data, search: scheduledSearchRequest('schedule-test', { id: event.data.id, text }, sessionId) }
  assert.deepEqual(actual, JSON.parse(await readFile(new URL('./expected/scheduled-search.json', import.meta.url), 'utf8')))
})
