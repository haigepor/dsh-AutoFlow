/** Deterministic model I/O for the commentary profile smoke. */
import type { Context } from '@deepseek-ai/cordis'
import { LlmAdapter, type GenerateOptions, type StreamChunk } from '@deepseek-ai/dsh-llm'

/** Opening markers that identify the tier the model actually received. */
const TIER_MARKERS = [
  ['detailed', '先用一小段话交代这轮的做法'],
  ['standard', '先用一两句话开场'],
  ['concise', '在发起第一次工具调用之前先输出一句简短可见的文字回应'],
] as const

class CommentaryAdapter extends LlmAdapter {
  async * stream(options: GenerateOptions): AsyncIterable<StreamChunk> {
    const latest = options.messages.findLast(message => message.source?.kind === 'runtime-context')
    const context = latest?.content.filter(block => block.type === 'text').map(block => block.text).join('\n') ?? ''
    const tier = TIER_MARKERS.find(([, marker]) => context.includes(marker))?.[0]
    const text = tier === undefined ? 'guidance disabled' : `guidance ${tier}`
    yield { type: 'block-start', index: 0, blockType: 'text' }
    yield { type: 'text-delta', index: 0, text }
    yield { type: 'block-end', index: 0, block: { type: 'text', text } }
    yield { type: 'usage', usage: { inputTokens: 1, outputTokens: 1 } }
    yield { type: 'finish', reason: { kind: 'stop' } }
  }
}

export const name = 'commentary-mock'
export const inject = ['llm']

/** Register the fixture's external model adapter. */
export function apply(ctx: Context): void {
  ctx.effect(() => ctx.llm.registerAdapter(['commentary-mock'], new CommentaryAdapter()))
}
