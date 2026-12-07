/** Authenticated browser operations for crop work, gallery accounts and wallpaper receipts. */
import { EventSourceParserStream } from 'eventsource-parser/stream'
import * as z from 'zod'
import { sourcingOperations } from '../shared/sourcing.ts'
import { sourcingExecutionStreamFrameSchema, type SourcingExecutionDetail } from '../shared/sourcing-execution.ts'

/** Follow one recorded request, receiving its current captured output until settlement. */
export type FollowSourcingExecution = (request: { id: SourcingExecutionDetail['runId']; requestId: SourcingExecutionDetail['requestId'] }, receive: (detail: SourcingExecutionDetail) => void, signal: AbortSignal) => Promise<void>
import type { ActionArgs } from './contract.ts'

/** Exact compatibility vision request observed in the current batch view. */
export type WallpaperVisionReasoningRequest = { readonly runId: string; readonly imageVersionId: string; readonly requestId: string }

/** Stream the latest displayable snapshot for one vision request until it settles. */
export type FollowWallpaperVisionReasoning = (request: WallpaperVisionReasoningRequest, onText: (text: string) => void, signal: AbortSignal) => Promise<void>

/** The request lane shared by the crop workbench and progress readers. */
export interface ClientTransport {
  invoke(operation: string, args: ActionArgs, signal?: AbortSignal): Promise<unknown>
}

const wallpaperVisionText = z.string()
const galleryOperations = new Set([
  'gallery-validate', 'gallery-collections', 'gallery-photos',
  'gallery-login-start', 'gallery-login-status', 'gallery-login-retry', 'gallery-login-finish', 'gallery-login-cancel',
])
const dataOperations = new Set([
  ...sourcingOperations,
  'config-read', 'config-save', 'vision-models', 'local-files-list', 'crop-test-options',
  'direct-crop-list', 'direct-crop-replace', 'direct-crop-start', 'direct-crop-delete', 'direct-crop-stop-delete', 'direct-crop-export',
  'server-queue-read', 'server-queue-configure', 'server-queue-pull', 'server-queue-start', 'server-queue-import-retry', 'server-queue-import-delete', 'server-queue-retry', 'server-queue-recheck',
  'image-storage-read', 'image-storage-files', 'image-storage-directory-pick', 'image-storage-clean', 'image-storage-delete', 'image-storage-migrate', 'image-storage-migration-resume',
  'wallpaper-read', 'wallpaper-options', 'wallpaper-control', 'wallpaper-continue', 'wallpaper-preview-review', 'wallpaper-plan-update', 'wallpaper-experience', 'wallpaper-experience-action', 'wallpaper-case',
])

/** @param dependencies Same-origin fetch and plugin lifetime. @returns Request lane and wallpaper model stream. */
export function createCuratorTransport(dependencies: { fetch: typeof fetch; baseUrl: string; signal: AbortSignal }): ClientTransport & { followWallpaperModel: FollowWallpaperVisionReasoning; followSourcingExecution: FollowSourcingExecution } {
  return {
    async invoke(operation, args, signal) {
      const route = operation === 'local-reference-pick' ? 'local-reference' : galleryOperations.has(operation) ? 'gallery' : dataOperations.has(operation) ? 'data' : undefined
      if (!route) throw new Error(`visual-curator-operation-unavailable: ${operation}`)
      const response = await dependencies.fetch(new URL(`api/visual-curator/${route}`, dependencies.baseUrl), {
        method: 'POST', credentials: 'same-origin', cache: 'no-store', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ operation, args }), signal: signal ? AbortSignal.any([signal, dependencies.signal]) : dependencies.signal,
      })
      const payload: unknown = await response.json()
      if (!response.ok) {
        if (payload && typeof payload === 'object' && 'error' in payload) throw payload.error
        throw new Error('workspace-data-unavailable')
      }
      if (!payload || typeof payload !== 'object' || !('ok' in payload)) throw new Error('invalid-action-response')
      if (payload.ok === true && 'value' in payload) return payload.value
      throw 'error' in payload ? payload.error : new Error('invalid-action-response')
    },
    async followSourcingExecution(args, receive, signal) {
      const lifetime = new AbortController()
      let reader: ReadableStreamDefaultReader<import('eventsource-parser').EventSourceMessage> | undefined
      let ended = false
      try {
        const response = await dependencies.fetch(new URL('api/visual-curator/sourcing-execution-stream', dependencies.baseUrl), {
          method: 'POST', credentials: 'same-origin', cache: 'no-store', headers: { 'content-type': 'application/json', accept: 'text/event-stream' },
          body: JSON.stringify({ operation: 'sourcing-execution-follow', args }), signal: AbortSignal.any([signal, dependencies.signal, lifetime.signal]),
        })
        if (!response.ok || !response.body || !/^text\/event-stream(?:;|$)/iu.test(response.headers.get('content-type') ?? '')) throw new Error('sourcing-execution-stream-unavailable')
        reader = response.body.pipeThrough(new TextDecoderStream()).pipeThrough(new EventSourceParserStream()).getReader()
        for (;;) {
          const frame = await reader.read()
          if (frame.done) { ended = true; break }
          const { detail } = sourcingExecutionStreamFrameSchema.parse(JSON.parse(frame.value.data))
          if (detail.runId !== args.id || detail.requestId !== args.requestId) throw new Error('sourcing-execution-stream-owner-mismatch')
          receive(detail)
        }
      } finally { if (!ended) lifetime.abort(); reader?.releaseLock() }
    },
    async followWallpaperModel(args, receive, signal) {
      const lifetime = new AbortController()
      let reader: ReadableStreamDefaultReader<import('eventsource-parser').EventSourceMessage> | undefined
      try {
        const response = await dependencies.fetch(new URL('api/visual-curator/wallpaper-model-stream', dependencies.baseUrl), {
          method: 'POST', credentials: 'same-origin', cache: 'no-store', headers: { 'content-type': 'application/json', accept: 'text/event-stream' },
          body: JSON.stringify({ operation: 'wallpaper-model-follow', args }), signal: AbortSignal.any([signal, dependencies.signal, lifetime.signal]),
        })
        if (!response.ok || !response.body || !/^text\/event-stream(?:;|$)/iu.test(response.headers.get('content-type') ?? '')) throw new Error('wallpaper-model-stream-unavailable')
        reader = response.body.pipeThrough(new TextDecoderStream()).pipeThrough(new EventSourceParserStream()).getReader()
        for (;;) {
          const frame = await reader.read()
          if (frame.done) break
          receive(wallpaperVisionText.parse(JSON.parse(frame.value.data)))
        }
      } finally { lifetime.abort(); reader?.releaseLock() }
    },
  }
}
