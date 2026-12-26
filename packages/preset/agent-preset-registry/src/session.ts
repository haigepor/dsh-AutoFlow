/**
 * The creation header records the initial preset. The projection replays selection changes for subsequent
 * turns. A recorded turn closes the initial picker without preventing an explicit between-turn switch.
 * @see [Preset selection](../README.md#preset-selection)
 * @module @deepseek-ai/dsh-agent-preset-registry/session
 */

import type { ProjectionDefinition } from '@deepseek-ai/dsh-session-projection'
import { z } from 'zod'

declare module '@deepseek-ai/dsh-session/types' {
  interface SessionEventMap {
    /**
     * The session's agent preset was chosen after creation, between turns.
     * Log-only: it records the composition later turns ran
     * under, so a resumed or forked session rebuilds the same one instead of
     * the header's creation-time value. Subagent restoration reads this saved
     * selection independently of its creator (`dsh-subagent` README,
     * "Restoring child composition").
     */
    'agent-preset/selected': { agentPreset: string }
  }
}

const agentPresetSchema = z.union([z.string(), z.null()])

/** Current Session preset, initialized from its header and advanced by selection events. */
export const agentPresetProjectionDefinition = {
  key: 'agentPreset',
  stateSchema: agentPresetSchema,
  init: header => header.agentPreset ?? null,
  apply: (state, event) => event.type === 'agent-preset/selected'
    ? event.data.agentPreset
    : state,
  wire: { viewSchema: agentPresetSchema, view: state => state },
  stateVersion: 1,
} satisfies ProjectionDefinition<'agentPreset', string | null>

/**
 * How far a Session's log has committed to a preset: none recorded, one
 * recorded with no turn started since, or a turn started under the recorded one.
 */
const agentPresetCommitmentSchema = z.enum(['unrecorded', 'recorded', 'started'])

/**
 * Whether an imported Session still needs a composer picker. A turn under
 * a recorded preset retires the picker, not the header's explicit switch.
 */
export const agentPresetSelectableProjectionDefinition = {
  key: 'agentPresetSelectable',
  stateSchema: agentPresetCommitmentSchema,
  init: header => header.agentPreset === undefined ? 'unrecorded' : 'recorded',
  apply: (state, event) => {
    if (state === 'started') return state
    if (event.type === 'agent-preset/selected') return 'recorded'
    return event.type === 'turn/start' && state === 'recorded' ? 'started' : state
  },
  wire: { viewSchema: z.boolean(), view: state => state !== 'started' },
  stateVersion: 1,
} satisfies ProjectionDefinition<'agentPresetSelectable', z.infer<typeof agentPresetCommitmentSchema>>
