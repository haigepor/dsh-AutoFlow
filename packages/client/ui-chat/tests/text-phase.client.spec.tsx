/** Protocol text-phase projection across event projection, turn-process, and assistant reply helpers. */
import { describe, expect, it } from 'vitest'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { ContentBlock, MessageId } from '@deepseek-ai/dsh-llm/types'
import { assistantReplyPhase } from '../src/client/contract/assistant-content.ts'
import type { AssistantChatData } from '../src/client/contract/chat-nodes.ts'
import type { TurnProcessSpec } from '../src/client/contract/turn-process.ts'
import { emptyAssistantBlock, toAssistantBlock } from '../src/client/conversation-nodes/event-projection.ts'
import { turnProcessDefinition } from '../src/client/conversation-nodes/turn-process.ts'
import type { ConversationStepDataMap, TurnLocation } from '@deepseek-ai/dsh-client-ui-conversation/client'
import { SessionSeq } from '@deepseek-ai/dsh-session/types'

function makeStepData(data: AssistantChatData): TurnLocation['steps'][number]['data'] {
  const entries: Partial<ConversationStepDataMap> = { 'assistant-step': data }
  return {
    get: <Key extends keyof ConversationStepDataMap>(key: Key): Readonly<ConversationStepDataMap[Key]> | undefined => entries[key],
    source: () => ({ getSnapshot: () => undefined, subscribe: () => () => {} }),
  }
}

describe('text phase projection', () => {
  it('threads optional text phase through event projection helpers', () => {
    const commentary: ContentBlock = { type: 'text', text: 'Checking logs', phase: 'commentary' }
    const plain: ContentBlock = { type: 'text', text: 'Plain reply' }
    expect(toAssistantBlock(commentary)).toEqual({ kind: 'text', text: 'Checking logs', phase: 'commentary' })
    expect(toAssistantBlock(plain)).toEqual({ kind: 'text', text: 'Plain reply' })
    expect(emptyAssistantBlock('text', 'final_answer')).toEqual({ kind: 'text', text: '', phase: 'final_answer' })
    expect(emptyAssistantBlock('text')).toEqual({ kind: 'text', text: '' })
  })

  it('classifies assistant reply phase across commentary, final_answer, and unannotated blocks', () => {
    expect(assistantReplyPhase([{ kind: 'reasoning', text: 'hmm' }, { kind: 'text', text: '  ' }])).toBeUndefined()
    expect(assistantReplyPhase([{ kind: 'text', text: 'Checking', phase: 'commentary' }])).toBe('commentary')
    expect(assistantReplyPhase([
      { kind: 'text', text: 'Checking', phase: 'commentary' },
      { kind: 'text', text: 'All fixed.', phase: 'final_answer' },
    ])).toBe('final_answer')
    expect(assistantReplyPhase([
      { kind: 'text', text: 'Checking', phase: 'commentary' },
      { kind: 'text', text: 'Unannotated' },
    ])).toBeUndefined()
    expect(assistantReplyPhase([
      { kind: 'text', text: 'Checking', phase: 'commentary' },
      { kind: 'other', block: { custom: true } },
    ])).toBeUndefined()
  })

  it('uses explicit phase in turn-process answer selection before tool-call heuristics', () => {
    const makeTurn = (data: AssistantChatData): TurnLocation => ({
      turn: 1,
      status: 'closed',
      start: { type: 'turn/start', seq: SessionSeq(1), time: 1, data: { turn: 1 } },
      end: { type: 'turn/end', seq: SessionSeq(5), time: 5, data: { turn: 1, reason: { kind: 'completed' } } },
      steps: [{
        turn: 1,
        step: 1,
        status: 'closed',
        start: { type: 'step/start', seq: SessionSeq(2), time: 2, data: { turn: 1, step: 1 } },
        end: { type: 'step/end', seq: SessionSeq(4), time: 4, data: { turn: 1, step: 1 } },
        data: makeStepData(data),
      }],
      data: { get: () => undefined, source: () => ({ getSnapshot: () => undefined, subscribe: () => () => {} }) },
    })

    const buildSpec = (blocks: AssistantChatData['blocks']): TurnProcessSpec | null => {
      const assistantData: AssistantChatData = {
        status: 'settled',
        turn: 1,
        step: 1,
        time: 3,
        blocks,
        finalNode: { kind: 'assistant', seq: 3, time: 3, turn: 1, step: 1, blocks, messageId: brandString<MessageId>('msg-1') },
      }
      const turn = makeTurn(assistantData)
      const startEvent = turn.start!
      const startMatch = { event: startEvent, location: { kind: 'turn' as const, turn }, role: 'start' as const }
      const state = turnProcessDefinition.start!(
        { id: '1', matches: [startMatch], start: startMatch, current: new Map() } as never,
        startMatch as never,
        undefined as never,
      )
      const result = turnProcessDefinition.buildLocationData!(
        { id: '1', state, matches: [startMatch], start: startMatch, current: new Map() } as never,
        'turn',
        null,
      )
      return result?.kind === 'turn' && result.key === 'turn-process' ? result.value as TurnProcessSpec : null
    }

    // Commentary-only step is not treated as the final answer even without tool calls.
    expect(buildSpec([{ kind: 'text', text: 'Still checking', phase: 'commentary' }])?.answerStep).toBeNull()
    // Explicit final_answer step is recognized as the final answer.
    expect(buildSpec([{ kind: 'text', text: 'Resolved.', phase: 'final_answer' }])?.answerStep).toBe(1)
    // A single step mixing inline commentary and final_answer marks inlineReasoning so the commentary folds cleanly.
    expect(buildSpec([
      { kind: 'text', text: 'Checking config', phase: 'commentary' },
      { kind: 'text', text: 'Resolved.', phase: 'final_answer' },
    ])).toMatchObject({ answerStep: 1, inlineReasoning: true })
  })
})
