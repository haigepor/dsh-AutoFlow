/* One in-flight request for the document. New text replaces queued snapshots of the same fence. */
import { fenceGrammar, type StreamingHighlightFrame } from './highlight.ts'

interface Input {
  code: string
  lang: string
  streaming: boolean
}

/** Requests are ordered on a private worker port; replies are deltas for the sole active scan. */
export type HighlightRequest =
  | { kind: 'release'; id: number }
  | Input & { kind: 'scan'; id: number; grammar?: Awaited<ReturnType<typeof fenceGrammar>> }

type Reply = StreamingHighlightFrame & { fresh: boolean }

/** One block's attachment to the shared queue. */
export interface HighlightTicket {
  /** Replace any outstanding, not yet started work for the same block. */
  update(input: Input): void
  /** Release the worker's incremental state for this block. */
  dispose(): void
}

interface Fence {
  id: number
  receive: (input: Input, frame: Reply) => void
  failed: () => void
}

/** A viewport keeps its tokenizer alive while at least one highlighted block is present. */
export class HighlightQueue {
  private worker: Worker | undefined
  private nextId = 0
  private readonly clients = new Set<Fence>()
  private readonly pending = new Map<Fence, Input>()
  private readonly registered = new Set<string>()
  private active: Fence | undefined

  /** Attach a fence and retain only its latest waiting update.
   * @param receive - Consume ordered deltas, including intermediate completed lines.
   * @param failed - Restore local highlighting if the worker cannot serve this viewport.
   * @returns Update and disposal operations bound to this fence.
   */
  attach(receive: Fence['receive'], failed: Fence['failed']): HighlightTicket {
    const fence = { id: ++this.nextId, receive, failed }
    this.clients.add(fence)
    return {
      update: (input: Input) => {
        this.pending.set(fence, input)
        this.pump()
      },
      dispose: () => {
        this.clients.delete(fence)
        this.pending.delete(fence)
        if (!this.clients.size) this.stop()
        else this.worker?.postMessage({ kind: 'release', id: fence.id } satisfies HighlightRequest)
      },
    }
  }

  private stop(): void {
    this.worker?.terminate()
    this.worker = undefined
    this.active = undefined
    this.registered.clear()
  }

  private pump(): void {
    if (this.active) return
    const fence = this.pending.keys().next().value
    if (!fence) return
    this.active = fence
    void this.scan(fence).catch((error) => {
      if (this.active === fence) this.fail(error)
    })
  }

  private async scan(fence: Fence): Promise<void> {
    if (!this.worker) {
      const runtime = await import('./highlight-runtime.ts')
      if (this.active !== fence) return
      const worker = runtime.createHighlightWorker()
      this.worker = worker
      worker.onerror = worker.onmessageerror = (event: Event) => {
        if (this.worker === worker) this.fail(event)
      }
    }
    const worker = this.worker
    const lang = this.pending.get(fence)?.lang
    const grammar = lang && !this.registered.has(lang) ? await fenceGrammar(lang) : undefined
    if (this.active !== fence) return
    const input = this.pending.get(fence)
    if (!input || input.lang !== lang) {
      this.active = undefined
      this.pump()
      return
    }
    this.pending.delete(fence)
    this.registered.add(input.lang)
    worker.onmessage = ({ data }: MessageEvent<Reply>) => {
      if (this.active !== fence) return
      worker.onmessage = null
      this.active = undefined
      if (this.clients.has(fence)) fence.receive(input, data)
      this.pump()
    }
    worker.postMessage({ kind: 'scan', id: fence.id, ...input, ...(grammar && { grammar }) } satisfies HighlightRequest)
  }

  private fail(error: unknown): void {
    console.warn('Background code highlighting failed; using the local tokenizer.', error)
    this.stop()
    this.pending.clear()
    for (const client of this.clients) client.failed()
  }
}
