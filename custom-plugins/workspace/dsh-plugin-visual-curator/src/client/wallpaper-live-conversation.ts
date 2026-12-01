/** Read the active canvas request from the native conversation's live Assistant projection. */
import type { ISessions, SessionBinding, SessionReference } from '@deepseek-ai/dsh-api-session-controller/client'
import { brandString } from '@deepseek-ai/dsh-brand'
import type {} from '@deepseek-ai/dsh-client-ui-chat/src/client/conversation-nodes/tool.ts'
import type { ChatNode, ChatSnapshot } from '@deepseek-ai/dsh-client-ui-chat/client'
import { reasoningText } from '@deepseek-ai/dsh-client-ui-chat/src/client/reasoning-text.ts'
import type { ConversationBinding } from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { z } from 'zod'

declare module '@deepseek-ai/dsh-api-session-controller/client' {
  interface SessionReferenceSourceMap {
    /** One visible Visual Curator request reading native model work. */
    visualCuratorCanvas: unknown
  }
}

/** Exact native input owning the model work for one canvas stage. */
export interface WallpaperLiveConversationRequest {
  readonly kind: 'preparation' | 'native' | 'native-session'
  readonly sessionId: string
  /** Native-session requests use the frozen task identity; their initial native input has no RPC id. */
  readonly requestId: string
  readonly parentSessionId?: string
}

/** Exact compatibility vision request observed in the current batch view. */
export type WallpaperVisionReasoningRequest = { readonly runId: string; readonly imageVersionId: string; readonly requestId: string }

/** Stream the latest displayable snapshot for one vision request until it settles. */
export type FollowWallpaperVisionReasoning = (request: WallpaperVisionReasoningRequest, onText: (text: string) => void, signal: AbortSignal) => Promise<void>

/** Display-ready reasoning and whether the model still streams. */
export interface WallpaperLiveReasoning {
  readonly text: string
  readonly response?: string
  readonly streaming: boolean
  readonly startedAt?: number
  readonly tools?: readonly { name: string; preparing: boolean; status?: 'preparing' | 'running' | 'completed' | 'failed'; arguments?: string; result?: string }[]
}

/** Read-only subscriptions while a canvas stage owns an active model request. */
export interface WallpaperLiveConversation {
  /** @param request - live request selected by the canvas. @param onReasoning - current display state. @returns Stops reading and releases the Session. */
  watch(request: WallpaperLiveConversationRequest, onReasoning: (reasoning: WallpaperLiveReasoning | undefined) => void): () => void
  /** @param request - exact vision request. @param onReasoning - stream value, or absence when falling back to polling. @returns Stops the compatibility stream. */
  watchVision?(request: WallpaperVisionReasoningRequest, onReasoning: (reasoning: WallpaperLiveReasoning | undefined) => void): () => void
}

const nativeInput = z.object({ source: z.object({ kind: z.literal('user'), rpcId: z.string() }) })

interface LiveChatBinding extends Pick<ConversationBinding, 'openTurn'> {
  target(target: 'chat'): {
    subscribe: ConversationBinding['openTurn']['subscribe']
    getSnapshot(): ChatSnapshot | undefined
  }
}

function requestStep(chat: ChatSnapshot, turn: number, request: WallpaperLiveConversationRequest): number | undefined {
  const keys = chat.locations.getTurn(turn)
  for (let index = keys.length - 1; index >= 0; index--) {
    const key = keys[index]
    const node = key === undefined ? undefined : chat.nodes.get(key) as ChatNode | undefined
    if (node === undefined) continue
    const step = node.location.kind === 'step' ? node.location.step.step : 1
    if (request.kind === 'native-session' && node.kind === 'tool-call' && !('phase' in node.data.root)
      && (node.data.root.name === 'claim_wallpaper_task' || node.data.root.name === 'claim_visual_task')
      && node.data.root.content.some(block => block.type === 'text' && block.text.includes(request.requestId))) return step
    if (request.kind === 'native-session' && (node.kind === 'turn-trigger' || node.kind === 'context')
      && node.data.content.some(block => block.type === 'text' && block.text.includes(request.requestId))) return step
    if (request.kind === 'preparation' && node.kind === 'visual-curator-wallpaper-request') {
      return node.turnProcessGroup?.sectionKey === request.requestId ? step : undefined
    }
    if (node.kind === 'user' || node.kind === 'steering') {
      if (request.kind === 'native-session') return step
      return request.kind === 'native' && nativeInput.safeParse(node.data).data?.source.rpcId === request.requestId ? step : undefined
    }
  }
  return undefined
}

/**
 * Keep native conversation ownership only while a visible canvas card needs it.
 * @param sessions - native Session retention.
 * @param uiConversation - per-Session native Chat projections.
 * @param followVision - displayable reasoning stream for direct vision work.
 * @returns A scoped reader of the same Assistant data shown in Chat.
 */
export function createWallpaperLiveConversation(
  sessions: Pick<ISessions, 'retain' | 'list'>,
  uiConversation: { binding(source: SessionBinding): LiveChatBinding },
  followVision?: FollowWallpaperVisionReasoning,
): WallpaperLiveConversation {
  return {
    ...(followVision ? { watchVision(request, onReasoning) {
      const controller = new AbortController()
      let latest: string | undefined
      void followVision(request, text => {
        if (controller.signal.aborted) return
        latest = text
        onReasoning({ text, streaming: true })
      }, controller.signal).then(() => {
        if (!controller.signal.aborted && latest !== undefined) onReasoning({ text: latest, streaming: false })
      }, () => {
        if (!controller.signal.aborted) onReasoning(undefined)
      })
      return () => controller.abort()
    } } : {}),
    watch(request, onReasoning) {
      const abort = new AbortController()
      const id = brandString<SessionId>(request.sessionId)
      const parent = request.parentSessionId === undefined ? undefined : brandString<SessionId>(request.parentSessionId)
      const target = parent === undefined ? id : { childSessionId: id, parentSessionId: parent, mode: 'unknown' as const }
      let previous: WallpaperLiveReasoning | undefined
      let reference: SessionReference | undefined
      let stopDiscovery: (() => void) | undefined
      let stopChat: (() => void) | undefined
      let stopTurn: (() => void) | undefined
      let stopAssistant: (() => void) | undefined
      let stopTools: (() => void) | undefined
      let toolsTurn: number | undefined
      const report = (next: WallpaperLiveReasoning | undefined): void => {
        if (abort.signal.aborted || (previous?.text === next?.text && previous?.response === next?.response && previous?.streaming === next?.streaming && previous?.startedAt === next?.startedAt && JSON.stringify(previous?.tools) === JSON.stringify(next?.tools))) return
        previous = next
        onReasoning(next)
      }
      onReasoning(undefined)
      const stop = (): void => {
        if (abort.signal.aborted) return
        abort.abort()
        stopDiscovery?.()
        stopAssistant?.()
        stopTools?.()
        stopTurn?.()
        stopChat?.()
        reference?.release()
      }
      const attach = (binding: SessionBinding): void => {
        if (abort.signal.aborted) return
        if (binding.session.getSnapshot().openState === 'error') {
          stop()
          return
        }
        const conversation = uiConversation.binding(binding)
        const chat = conversation.target('chat')
        let source: ReturnType<ChatSnapshot['nodes']['turnDataSource']> | undefined
        let displayOwner: { turn: number; step: number } | undefined
        function publish(): void {
          const snapshot = chat.getSnapshot()
          const turn = conversation.openTurn.getSnapshot()
          const step = snapshot !== undefined && turn !== undefined ? requestStep(snapshot, turn, request) : undefined
          const currentTurn = turn === undefined ? undefined : snapshot?.timeline.turns.get(turn)
          const startedAt = step === undefined ? undefined : currentTurn?.start?.time
          const next = step !== undefined && turn !== undefined
            ? snapshot?.nodes.turnDataSource(turn, 'assistant-step') : undefined
          if (source !== next) {
            stopAssistant?.()
            source = next
            stopAssistant = next?.subscribe(publish)
          }
          const assistant = next?.getSnapshot().at(-1)
          const currentStep = currentTurn?.steps.at(-1)?.step
          if (snapshot === undefined || assistant === undefined || turn === undefined || step === undefined || assistant.step < step
            || (currentStep !== undefined && assistant.step !== currentStep)) {
            displayOwner = undefined
            report(startedAt === undefined ? undefined : { text: '', streaming: false, startedAt })
            return
          }
          const sourceTools = snapshot.nodes.turnDataSource(turn, 'tool-call')
          if (toolsTurn !== turn) {
            stopTools?.()
            toolsTurn = turn
            stopTools = sourceTools.subscribe(publish)
          }
          const tools = snapshot.locations.getTurn(turn).flatMap<NonNullable<WallpaperLiveReasoning['tools']>[number]>(key => {
            const tool = snapshot.nodes.get(key) as ChatNode | undefined
            if (tool?.kind !== 'tool-call' || tool.location.kind !== 'step' || tool.location.step.step < step) return []
            const root = tool.data.root
            const status = 'phase' in root ? root.phase === 'preparing' ? 'preparing' : 'running' : root.isError ? 'failed' : 'completed'
            const args = 'phase' in root ? root.phase === 'start' ? root.argsRaw : undefined : root.call?.argsRaw
            const result = 'phase' in root ? undefined : root.content.flatMap(block => block.type === 'text' ? [block.text] : []).join('\n')
            return [{ name: root.name, preparing: status === 'preparing', status, ...(args ? { arguments: args.slice(0, 2000) } : {}), ...(result ? { result: result.slice(0, 4000) } : {}) }]
          })
          const streaming = assistant.status === 'running'
          const recorded = assistant.blocks.flatMap(block => block.kind === 'reasoning' ? [reasoningText(block.text)] : [])
            .filter(text => text.trim() !== '').join('\n\n')
          const response = assistant.blocks.flatMap(block => block.kind === 'text' ? [block.text] : []).filter(text => text.trim() !== '').join('\n\n')
          // Model settlements can omit streamed reasoning while the same step's tools are still running.
          const text = recorded || (!streaming && displayOwner?.turn === turn && displayOwner.step === assistant.step ? previous?.text : undefined)
          displayOwner = { turn, step: assistant.step }
          report(text || response || tools.length || startedAt !== undefined ? { text: text ?? '', ...(response ? { response } : {}), streaming, ...(tools.length ? { tools } : {}), ...(startedAt === undefined ? {} : { startedAt }) } : undefined)
        }
        stopTurn = conversation.openTurn.subscribe(publish)
        stopChat = chat.subscribe(publish)
        publish()
      }
      const discover = (): void => {
        if (abort.signal.aborted) return
        const list = sessions.list.getSnapshot()
        const listed = list.byId[id]
        const catalog = parent === undefined ? undefined : list.projectionsBySession[parent]?.values.subagentCatalog
        const discovered = (list.ids.includes(id) && listed?.parentId === parent)
          || catalog?.some(child => child.id === id && child.mode !== 'external') === true
        if (!discovered) return
        stopDiscovery?.()
        // Preparation reserves specialist IDs before the Lead creates the corresponding Session.
        try {
          reference = sessions.retain(target, { source: 'visualCuratorCanvas', signal: abort.signal })
        } catch (_error) {
          // The Session was removed or its Controller shut down between discovery and retention.
          stop()
          return
        }
        void reference.ready.then(attach).catch(stop)
      }
      stopDiscovery = sessions.list.subscribe(discover)
      discover()
      return stop
    },
  }
}
