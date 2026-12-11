/** Deterministic model I/O for the commentary profile smoke. */
import type { Context } from '@deepseek-ai/cordis'
import { LlmAdapter, type GenerateOptions, type StreamChunk } from '@deepseek-ai/dsh-llm'

class CommentaryAdapter extends LlmAdapter {
  async * stream(options: GenerateOptions): AsyncIterable<StreamChunk> {
    const latest = options.messages.findLast(message => message.source?.kind === 'runtime-context')
    const context = latest?.content.filter(block => block.type === 'text').map(block => block.text).join('\n') ?? ''
    const text = context.includes('# Responsiveness') ? 'guidance enabled' : 'guidance disabled'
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
