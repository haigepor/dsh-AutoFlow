/** Durable request and submission receipts for native wallpaper preparation conversations. */
import type {} from '@deepseek-ai/dsh-api-session-controller'
import type {} from '@deepseek-ai/dsh-agent-preset-registry'
import type {} from '@deepseek-ai/dsh-subagent'
import type { UserMessage } from '@deepseek-ai/dsh-session'
import type { ProjectionDefinition } from '@deepseek-ai/dsh-session-projection'
import * as z from 'zod'
import {
  WALLPAPER_PREPARATION_PRESET, wallpaperNativeReceiptSchema, wallpaperPreparationRequestPrefix,
  wallpaperRequestMarker, wallpaperSpecialistPresets,
} from '../shared/wallpaper-preparation-session.ts'

const role = z.enum(['lead', 'specialist', 'crop', 'expansion'])
export type WallpaperPreparationRole = z.infer<typeof role>
const requestSchema = z.strictObject({ requestId: z.string(), messageId: z.string() })
const position = z.number().int().nonnegative()
const status = z.enum(['completed', 'interrupted', 'failed'])

const stateSchema = z.strictObject({
  role: role.nullable(), parentSessionId: z.string().optional(), firstChildInputSeen: z.boolean(),
  turn: position.nullable(), active: requestSchema.extend({ logged: z.boolean() }).optional(), mixed: z.boolean(),
  pending: requestSchema.extend({ target: z.enum(['next-step', 'next-turn']), index: position }).optional(),
  settled: requestSchema.extend({ status }).optional(), receipt: wallpaperNativeReceiptSchema.optional(),
})
export type WallpaperPreparationSessionState = z.infer<typeof stateSchema>

/** @param preset Native preset identity. @param isChild Whether the Session was delegated. @returns The workflow role if the preset is owned here. */
export function wallpaperRoleForPreset(preset: string | null | undefined, isChild: boolean): WallpaperPreparationRole | null {
  if (preset === WALLPAPER_PREPARATION_PRESET) return isChild ? 'specialist' : 'lead'
  if (preset === wallpaperSpecialistPresets.crop) return 'crop'
  if (preset === wallpaperSpecialistPresets.expansion) return 'expansion'
  return null
}

/** @param message Current native input. @returns The logical ID written by the workflow dispatcher. */
export function wallpaperRequestId(message: UserMessage): string | undefined {
  const marker = message.content.find(block => block.type === 'text' && block.text.startsWith(wallpaperRequestMarker))
  return marker?.type === 'text' ? marker.text.slice(wallpaperRequestMarker.length) : undefined
}

function workflowInput(state: WallpaperPreparationSessionState, message: UserMessage) {
  const requestId = wallpaperRequestId(message)
  if (!requestId) return
  const source = message.source
  if (state.role === 'lead') {
    const prefix = `${wallpaperPreparationRequestPrefix}${requestId}:`
    if (source.kind !== 'user' || !('rpcId' in source) || !source.rpcId.startsWith(prefix)) return
  } else if (source.kind === 'agent-message') {
    if (source.senderSessionId !== state.parentSessionId) return
  } else if (state.firstChildInputSeen || !state.parentSessionId || source.kind !== 'user' || 'rpcId' in source) return
  return { requestId, messageId: message.id }
}

/** One pending turn and one accepted receipt per specialist, reconstructed from native events. */
export const wallpaperPreparationSessionProjection = {
  key: 'visualCuratorWallpaperPreparation',
  stateVersion: 3,
  stateSchema,
  init: header => ({ role: wallpaperRoleForPreset(header.agentPreset, header.origin === 'subagent'),
    ...(header.origin === 'subagent' && header.parentSession ? { parentSessionId: header.parentSession } : {}),
    firstChildInputSeen: false, turn: null, mixed: false,
  }),
  apply(state, event) {
    if (event.type === 'agent-preset/selected') {
      const role = wallpaperRoleForPreset(event.data.agentPreset, state.parentSessionId !== undefined)
      return role === state.role ? state : { role,
        ...(state.parentSessionId ? { parentSessionId: state.parentSessionId } : {}),
        firstChildInputSeen: state.firstChildInputSeen, turn: null, mixed: false,
      }
    }
    if (state.role === null) return state
    switch (event.type) {
      case 'turn/start': return { ...state, turn: event.data.turn, mixed: false }
      case 'agent/inbox/spliced': {
        const { target, start, removedCount = 0, inserted, outcome } = event.data
        if (target !== 'next-step' && target !== 'next-turn') return state
        const { pending, ...remaining } = state
        let next = state
        if (pending?.target === target && pending.index >= start) {
          if (pending.index < start + removedCount) {
            const claimed = { requestId: pending.requestId, messageId: pending.messageId }
            next = outcome === 'canceled' ? { ...remaining, settled: { ...claimed, status: 'interrupted' } }
              : { ...remaining, active: { ...claimed, logged: false } }
          } else if (inserted.length !== removedCount) {
            next = { ...state, pending: { ...pending, index: pending.index + inserted.length - removedCount } }
          }
        }
        for (const [index, message] of inserted.entries()) {
          const request = workflowInput(state, message)
          if (request) return { ...next, pending: { ...request, target, index: start + index } }
        }
        return next
      }
      case 'user/message': {
        if (state.turn === null) return state
        const source = event.data.source
        if (source.kind !== 'user' && source.kind !== 'agent-message' && source.kind !== 'retry') return state
        const request = workflowInput(state, event.data)
        const firstChildInputSeen = state.role !== 'lead' || state.firstChildInputSeen
        if (!request || (state.active && (state.active.messageId !== request.messageId || state.active.logged))) {
          return { ...state, firstChildInputSeen, mixed: true }
        }
        return { ...state, active: { ...request, logged: true }, firstChildInputSeen }
      }
      case 'tool/result': {
        if (!state.active?.logged || state.mixed || event.data.turn !== state.turn || event.data.message.isError) return state
        const receipt = wallpaperNativeReceiptSchema.safeParse(event.data.meta).data
        return receipt?.requestId === state.active.requestId ? { ...state, receipt } : state
      }
      case 'turn/end': {
        const { active, ...remaining } = state
        if (!active) return state.turn === null ? state : { ...remaining, turn: null, mixed: false }
        const reason = event.data.reason
        const status = reason.kind === 'interrupted' || (reason.kind === 'aborted' && reason.reason.kind === 'disposed') ? 'interrupted'
          : reason.kind === 'completed' && !state.mixed ? 'completed' : 'failed'
        return { ...remaining, turn: null, mixed: false, settled: { requestId: active.requestId, messageId: active.messageId, status } }
      }
      default: return state
    }
  },
} satisfies ProjectionDefinition<'visualCuratorWallpaperPreparation', WallpaperPreparationSessionState>
