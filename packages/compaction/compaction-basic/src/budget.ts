/** Project recorded capacity and output limits under the active compaction policy. */
import { z } from 'zod'
import type { ProjectionDefinition } from '@deepseek-ai/dsh-session-projection'
import type { ResolvedConfig } from './types.ts'
import { resolveCompactSpec, resolveTargetPolicy, TargetPressureConfigError } from './config.ts'

const tokens = z.number().int().nonnegative()
const timing = {
  compactingSince: z.number().nullable(),
  lastCompactionMs: z.number().nonnegative().nullable(),
}
const stateSchema = z.object({
  provider: z.string(),
  model: z.string(),
  outputTokens: tokens,
  contextWindow: tokens.nullable(),
  ...timing,
}).strict()
type State = z.infer<typeof stateSchema>

function budget(config: ResolvedConfig, state: State) {
  const { contextWindow, provider, model, outputTokens } = state
  if (contextWindow === null || !config.auto) return null
  try {
    const policy = resolveTargetPolicy(config, { provider, model })
    const { thresholdTokens, headroomTokens } = resolveCompactSpec(policy, contextWindow, outputTokens)
    return { contextWindow, thresholdTokens, headroomTokens, outputTokens }
  } catch (error) {
    // The admission check owns policy errors; a broken budget must not stop Session replay.
    if (error instanceof TargetPressureConfigError) return null
    throw error
  }
}

/**
 * Persist route facts rather than a budget that can expire after configuration changes.
 * @param config - resolved policy used by the pressure check.
 * @returns registration for the context meter and running clock.
 */
export function budgetProjection(config: ResolvedConfig): Required<ProjectionDefinition<'contextBudget', State>> {
  return {
    key: 'contextBudget',
    stateVersion: 1,
    stateSchema,
    init: () => ({
      provider: '', model: '', outputTokens: 0, contextWindow: null,
      compactingSince: null, lastCompactionMs: null,
    }),
    apply(state, event) {
      switch (event.type) {
        case 'request/header': {
          const { provider, model, maxTokens } = event.data.header.config
          const same = provider === state.provider && model === state.model
          const outputTokens = maxTokens ?? 0
          if (same && outputTokens === state.outputTokens) return state
          return { ...state, provider, model, outputTokens, contextWindow: same ? state.contextWindow : null }
        }
        case 'request/context': {
          const { provider, model, contextWindow } = event.data
          if (provider !== state.provider || model !== state.model) return state
          return { ...state, contextWindow: contextWindow ?? null }
        }
        case 'compaction/start':
          return { ...state, compactingSince: event.time }
        case 'compaction/end':
          if (state.compactingSince === null) return state
          return { ...state, compactingSince: null, lastCompactionMs: Math.max(0, event.time - state.compactingSince) }
        case 'turn/start':
          return state.compactingSince === null ? state : { ...state, compactingSince: null }
        default:
          return state
      }
    },
    wire: {
      summary: false,
      viewSchema: z.object({
        budget: z.object({
          contextWindow: tokens, thresholdTokens: tokens, headroomTokens: tokens, outputTokens: tokens,
        }).strict().nullable(),
        ...timing,
      }).strict(),
      view: state => ({
        budget: budget(config, state),
        compactingSince: state.compactingSince,
        lastCompactionMs: state.lastCompactionMs,
      }),
    },
  }
}
