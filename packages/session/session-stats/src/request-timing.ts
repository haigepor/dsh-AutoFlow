/** Request boundaries stay observable before the first streamed token arrives. */
import { z } from 'zod'
import { assistantStreamFirstTokenTime } from '@deepseek-ai/dsh-llm'
import type { ProjectionDefinition } from '@deepseek-ai/dsh-session-projection'

const count = z.number().int().nonnegative()
const position = { turn: count, step: count }
const sample = z.object({
  ...position, elapsedMs: count, firstTokenMs: count.nullable(), preparationMs: count.nullable(),
  inputTokens: count.nullable(), cacheReadTokens: count.nullable(),
}).strict().nullable()
const viewSchema = z.object({
  preparingSince: count.nullable(),
  open: z.object({ ...position, since: count, switched: z.boolean() }).strict().nullable(),
  latest: sample,
  afterSwitch: sample,
}).strict()
const stateSchema = viewSchema.extend({
  route: z.object({ provider: z.string(), model: z.string() }).strict().nullable(),
  preparationMs: count.nullable(),
  first: count.nullable(),
})
type State = z.infer<typeof stateSchema>

/** One row per completed response, including retries within its step. */
export const requestTimingProjection = {
  key: 'requestTiming',
  stateVersion: 1,
  stateSchema,
  init: (): State => ({
    preparingSince: null, open: null, route: null, first: null, preparationMs: null,
    latest: null, afterSwitch: null,
  }),
  apply: (state, event) => {
    const { open, route } = state
    switch (event.type) {
      case 'turn/start':
        return { ...state, preparingSince: event.time, open: null }
      case 'step/start':
        return {
          ...state, first: null,
          preparationMs: state.preparingSince === null ? null : Math.max(0, event.time - state.preparingSince),
          preparingSince: null,
          open: { turn: event.data.turn, step: event.data.step, since: event.time, switched: false },
        }
      case 'request/header': {
        const { provider, model } = event.data.header.config
        if (route?.provider === provider && route.model === model) return state
        return {
          ...state, route: { provider, model }, afterSwitch: null,
          open: open && { ...open, switched: route !== null },
        }
      }
      case 'assistant/attempt':
      case 'assistant/message': {
        if (!open || open.turn !== event.data.turn || open.step !== event.data.step) return state
        const first = state.first ?? assistantStreamFirstTokenTime(event.data.stream) ?? null
        if (event.type === 'assistant/attempt') return state.first === first ? state : { ...state, first }
        const usage = event.data.usage
        const latest = {
          turn: open.turn, step: open.step, preparationMs: state.preparationMs,
          elapsedMs: Math.max(0, event.time - open.since),
          firstTokenMs: first === null ? null : Math.max(0, first - open.since),
          inputTokens: usage ? usage.inputTokens + (usage.cacheReadTokens ?? 0) + (usage.cacheWriteTokens ?? 0) : null,
          cacheReadTokens: usage ? usage.cacheReadTokens ?? 0 : null,
        }
        return { ...state, open: null, latest, afterSwitch: open.switched ? latest : state.afterSwitch }
      }
      case 'step/end':
      case 'turn/end':
        return open || state.preparingSince !== null ? { ...state, open: null, preparingSince: null } : state
      default:
        return state
    }
  },
  wire: {
    summary: false,
    viewSchema,
    view: ({ preparingSince, open, latest, afterSwitch }) => ({ preparingSince, open, latest, afterSwitch }),
  },
} satisfies ProjectionDefinition<'requestTiming', State>
