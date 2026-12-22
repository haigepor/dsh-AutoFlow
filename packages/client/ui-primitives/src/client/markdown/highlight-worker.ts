/* One incremental tokenizer per growing fence. Grammar definitions arrive once per worker. */
import { createTokenizer, FenceTokenizer } from './highlight-engine.ts'
import type { HighlightRequest } from './highlight-queue.ts'

const engine = createTokenizer([])
class BackgroundFence extends FenceTokenizer {
  protected engine() { return engine }
  protected resolve(lang: string | undefined) { return lang }
}

const streams = new Map<number, BackgroundFence>()
globalThis.onmessage = ({ data }: MessageEvent<HighlightRequest>) => {
  if (data.kind === 'release') {
    streams.delete(data.id)
    return
  }
  if (data.grammar) engine.loadLanguageSync(data.grammar)
  const previous = streams.get(data.id)
  const fence = previous ?? new BackgroundFence()
  const frame = fence.updateFrame(data.code, data.lang)
  if (data.streaming) streams.set(data.id, fence)
  else streams.delete(data.id)
  globalThis.postMessage({ ...frame, fresh: !previous })
}
