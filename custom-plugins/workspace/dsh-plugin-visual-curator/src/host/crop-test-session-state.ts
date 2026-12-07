/** Recover the current Visual Curator request and its last settled turn from native Session events. */
import type {} from '@deepseek-ai/dsh-api-session-controller'
import type {} from '@deepseek-ai/dsh-agent-preset-registry'
import type {} from '@deepseek-ai/dsh-agent'
import type { UserMessage } from '@deepseek-ai/dsh-session'
import type { ProjectionDefinition } from '@deepseek-ai/dsh-session-projection'
import * as z from 'zod'

/** The native preset identifies embedded Visual Curator crop-test conversations. */
export const CROP_TEST_PRESET = 'visual-curator-crop-test'
/** Expansion planning runs in its own native preset with no domain tools. */
export const EXPANSION_TEST_PRESET = 'visual-curator-expansion-test'
/** Crop-test prompts use this namespace within the native Session's request IDs. */
export const CROP_TEST_REQUEST_PREFIX = 'vc-crop:'
/** Expansion prompts use a separate request namespace. */
export const EXPANSION_TEST_REQUEST_PREFIX = 'vc-crop:vision:'

const position = z.number().int().nonnegative()
const status = z.enum(['completed', 'failed', 'interrupted'])
const reply = z.strictObject({ text: z.string(), provider: z.string(), model: z.string() })
const stateSchema = z.strictObject({
  purpose: z.enum(['crop', 'expansion']).nullable(),
  turn: position.nullable(),
  pending: z.strictObject({ requestId: z.string(), index: position }).optional(),
  active: z.strictObject({ requestId: z.string(), logged: z.boolean(), mixed: z.literal(true).optional(), reply: reply.optional() }).optional(),
  settled: z.strictObject({ requestId: z.string(), status, answer: reply.extend({ turn: position }).optional() }).optional(),
})
type State = z.infer<typeof stateSchema>

function purposeForPreset(preset: string | undefined): State['purpose'] {
  if (preset === CROP_TEST_PRESET) return 'crop'
  if (preset === EXPANSION_TEST_PRESET) return 'expansion'
  return null
}

/** @param requestId Native prompt identity. @param purpose Owning preset's purpose. @returns Whether the request belongs to the workflow. */
export function isWorkflowRequest(requestId: string, purpose: NonNullable<State['purpose']>): boolean {
  const expansion = requestId.startsWith(EXPANSION_TEST_REQUEST_PREFIX)
  return purpose === 'expansion' ? expansion : requestId.startsWith(CROP_TEST_REQUEST_PREFIX) && !expansion
}

function workflowRequestId(message: UserMessage, purpose: NonNullable<State['purpose']>): string | undefined {
  const source = message.source
  if (source.kind === 'user' && 'rpcId' in source && isWorkflowRequest(source.rpcId, purpose)) return source.rpcId
}

/** Private receipt tracking for one sequential image batch per Session. */
export const cropTestSessionProjection = {
  key: 'visualCuratorCropTest',
  stateVersion: 2,
  stateSchema,
  init: header => ({ purpose: purposeForPreset(header.agentPreset), turn: null }),
  apply(state, event) {
    if (event.type === 'agent-preset/selected') {
      const purpose = purposeForPreset(event.data.agentPreset)
      return purpose === state.purpose ? state : { purpose, turn: null }
    }
    const { purpose, active } = state
    if (purpose === null) return state
    switch (event.type) {
      case 'turn/start': return { ...state, turn: event.data.turn }
      case 'user/message': {
        if (!active) return state
        if (workflowRequestId(event.data, purpose) === active.requestId) return { ...state, active: { ...active, logged: true } }
        if (event.data.source.kind !== 'user' && event.data.source.kind !== 'retry') return state
        return { ...state, active: { ...active, mixed: true } }
      }
      case 'assistant/message': {
        if (purpose !== 'expansion' || !active?.logged || active.mixed || event.data.turn !== state.turn) return state
        const text = event.data.message.content.flatMap(part => part.type === 'text' ? [part.text] : []).join('')
        const { provider, model } = event.data.message.source
        return { ...state, active: { ...active, reply: { text, provider, model } } }
      }
      case 'turn/end': {
        const { active, turn, ...remaining } = state
        if (active === undefined || turn === null) return { ...remaining, turn: null }
        const reason = event.data.reason
        const status = reason.kind === 'interrupted' || (reason.kind === 'aborted' && reason.reason.kind === 'disposed') ? 'interrupted'
          : reason.kind === 'completed' && !active.mixed ? 'completed' : 'failed'
        const answer = status === 'completed' && active.reply ? { ...active.reply, turn } : undefined
        return { ...remaining, turn: null, settled: { requestId: active.requestId, status, ...(answer ? { answer } : {}) } }
      }
      case 'agent/inbox/spliced': {
        if (event.data.target !== 'next-turn') return state
        const { start, removedCount = 0, inserted, outcome } = event.data
        const { pending, ...remaining } = state
        let next = state
        if (pending && pending.index >= start) {
          if (pending.index < start + removedCount) {
            next = outcome === 'canceled' || state.turn === null
              ? { ...remaining, settled: { requestId: pending.requestId, status: 'failed' } }
              : { ...remaining, active: { requestId: pending.requestId, logged: false } }
          } else if (inserted.length !== removedCount) {
            next = { ...state, pending: { ...pending, index: pending.index + inserted.length - removedCount } }
          }
        }
        for (const [index, message] of inserted.entries()) {
          const requestId = workflowRequestId(message, purpose)
          if (!requestId || (next.settled?.requestId === requestId && next.settled.status === 'failed')) continue
          return { ...next, pending: { requestId, index: start + index } }
        }
        return next
      }
      default: return state
    }
  },
} satisfies ProjectionDefinition<'visualCuratorCropTest', State>
