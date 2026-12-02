/** Workspace reads and task/configuration commands use authenticated JSON routes. */
import type { ActionArgs } from './contract.ts'
import type { ClientTransport } from './store.ts'
import { EventSourceParserStream } from 'eventsource-parser/stream'
import { analysisStreamFrameSchema } from '../shared/analysis-process.ts'
import { z } from 'zod'
import type { FollowWallpaperVisionReasoning } from './wallpaper-live-conversation.ts'

const wallpaperVisionText = z.string()

/** Route large projections and explicit local-path registration through authenticated HTTP endpoints.
 * @param dependencies Host action adapter, same-origin fetch, document base and plugin lifetime.
 * @returns The shared store transport; failed reads are never retried as actions.
 */
export function createCuratorTransport(dependencies: { action(operation: string, args: ActionArgs): Promise<unknown>; fetch: typeof fetch; baseUrl: string; signal: AbortSignal }): ClientTransport & { followWallpaperModel: FollowWallpaperVisionReasoning } {
  async function follow<T>(route: string, operation: string, args: ActionArgs, schema: { parse(value: unknown): T }, receive: (frame: T) => void, signal: AbortSignal) {
    const lifetime = new AbortController()
    let reader: ReadableStreamDefaultReader<import('eventsource-parser').EventSourceMessage> | undefined
    try {
      const response = await dependencies.fetch(new URL(`api/visual-curator/${route}`, dependencies.baseUrl), {
        method: 'POST', credentials: 'same-origin', cache: 'no-store', headers: { 'content-type': 'application/json', accept: 'text/event-stream' },
        body: JSON.stringify({ operation, args }), signal: AbortSignal.any([signal, dependencies.signal, lifetime.signal]),
      })
      if (!response.ok || !response.body || !/^text\/event-stream(?:;|$)/iu.test(response.headers.get('content-type') ?? '')) throw new Error(`${route}-unavailable`)
      reader = response.body.pipeThrough(new TextDecoderStream()).pipeThrough(new EventSourceParserStream()).getReader()
      for (;;) { const frame = await reader.read(); if (frame.done) break; receive(schema.parse(JSON.parse(frame.value.data))) }
    } finally { lifetime.abort(); reader?.releaseLock() }
  }
  return { async invoke(operation, args, signal) {
    let payload: unknown
    if (['server-reference-list', 'server-reference-import', 'scheduled-search-progress', 'scheduled-pipeline-progress', 'scheduled-pipeline-stop', 'server-queue-read', 'server-queue-configure', 'server-queue-pull', 'server-queue-start', 'server-queue-import-retry', 'server-queue-import-delete', 'server-queue-retry', 'server-queue-recheck', 'direct-crop-list', 'direct-crop-replace', 'direct-crop-start', 'direct-crop-delete', 'direct-crop-stop-delete', 'direct-crop-export', 'wallpaper-read', 'wallpaper-start', 'wallpaper-options', 'wallpaper-control', 'wallpaper-continue', 'wallpaper-preview-review', 'wallpaper-plan-update', 'wallpaper-experience', 'wallpaper-experience-action', 'wallpaper-case', 'task-reference-list', 'task-reference-import', 'task-reference-start', 'search-launch-options', 'search-launch-datasets', 'search-launch-list', 'search-launch-start', 'search-launch-resume', 'search-launch-presentation', 'search-launch-stop', 'task-prepare', 'usage-list', 'analysis-detail', 'analysis-input', 'analysis-stop', 'analysis-pause', 'analysis-resume', 'reference-organize', 'reference-analyze', 'reference-state', 'vision-models', 'config-read', 'config-save', 'profile-save', 'profile-current', 'style-get', 'snapshot', 'search-batches', 'search-batch-detail', 'conversation-runs', 'run-get', 'run-control', 'run-delete', 'workflow-delete', 'export-get', 'export-start', 'datasets-list', 'dataset-get', 'references-list', 'local-files-list', 'reference-local-import', 'local-reference-pick', 'gallery-validate', 'gallery-collections', 'gallery-photos', 'gallery-import', 'gallery-import-progress', 'gallery-import-cancel', 'gallery-reference-start', 'gallery-reference-resume', 'gallery-reference-tasks', 'gallery-reference-stop', 'gallery-login-start', 'gallery-login-status', 'gallery-login-retry', 'gallery-login-finish', 'gallery-login-cancel'].includes(operation)) {
      const route = operation.startsWith('gallery-') ? 'api/visual-curator/gallery' : ['reference-local-import', 'local-reference-pick'].includes(operation) ? 'api/visual-curator/local-reference' : 'api/visual-curator/data'
      const response = await dependencies.fetch(new URL(route, dependencies.baseUrl), {
        method: 'POST', credentials: 'same-origin', cache: 'no-store', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ operation, args }), signal: signal ? AbortSignal.any([signal, dependencies.signal]) : dependencies.signal,
      })
      payload = await response.json()
      if (!response.ok) {
        if (payload && typeof payload === 'object' && 'error' in payload) throw payload.error
        throw new Error('workspace-data-unavailable')
      }
    } else payload = await dependencies.action(operation, args)
    if (!payload || typeof payload !== 'object' || !('ok' in payload)) throw new Error('invalid-action-response')
    if (payload.ok === true && 'value' in payload) return payload.value
    throw 'error' in payload ? payload.error : new Error('invalid-action-response')
  }, followAnalysis(args, receive, signal) {
    return follow('analysis-stream', 'analysis-follow', args, analysisStreamFrameSchema, receive, signal)
  }, followWallpaperModel(args, receive, signal) {
    return follow('wallpaper-model-stream', 'wallpaper-model-follow', args, wallpaperVisionText, receive, signal)
  } }
}
