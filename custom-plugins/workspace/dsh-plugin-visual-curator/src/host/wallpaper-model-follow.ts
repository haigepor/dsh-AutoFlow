/** Streams bounded model snapshots while keeping at most one unsent update for a slow reader. */

/** @param initial Current visible text, absent if the request has settled. @param subscribe Registers text updates and signals settlement with undefined. @param signal Request and profile lifetime. @returns A read-only SSE response that finishes with the observed model request. */
export function wallpaperModelFollowResponse(initial: string | undefined, subscribe: (receive: (text: string | undefined) => void) => () => void, signal: AbortSignal): Response {
  const encoder = new TextEncoder()
  let pending = initial, settled = initial === undefined, closed = false, scheduled = false
  let controller: ReadableStreamDefaultController<Uint8Array>
  let unsubscribe: (() => void) | undefined
  const cleanup = () => {
    closed = true
    pending = undefined
    unsubscribe?.()
    unsubscribe = undefined
    signal.removeEventListener('abort', abort)
  }
  const close = () => { cleanup(); controller.close() }
  const abort = () => { if (!closed) close() }
  const flush = () => {
    scheduled = false
    if (closed) return
    if (pending !== undefined && (controller.desiredSize ?? 0) > 0) {
      const text = pending
      pending = undefined
      controller.enqueue(encoder.encode(`data: ${JSON.stringify(text)}\n\n`))
    }
    if (settled && pending === undefined) close()
  }
  const body = new ReadableStream<Uint8Array>({
    start(stream) {
      controller = stream
      if (signal.aborted || settled) { close(); return }
      signal.addEventListener('abort', abort, { once: true })
      unsubscribe = subscribe(text => {
        if (closed || settled) return
        if (text === undefined) {
          settled = true
          unsubscribe?.()
          unsubscribe = undefined
        } else pending = text
        if (!scheduled) { scheduled = true; queueMicrotask(flush) }
      })
      flush()
    },
    pull: flush,
    cancel: cleanup,
  })
  return new Response(body, { headers: { 'content-type': 'text/event-stream; charset=utf-8', 'cache-control': 'private, no-store', 'x-accel-buffering': 'no' } })
}
