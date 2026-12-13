/** Deterministic model I/O for the commentary profile smoke. */
import type { Context } from '@deepseek-ai/cordis'
import { LlmAdapter, type GenerateOptions, type StreamChunk, type ToolCallId } from '@deepseek-ai/dsh-llm'

/** Opening markers that identify the tier the model actually received. */
const TIER_MARKERS = [
  ['detailed', '先用一小段话交代这轮的做法'],
  ['standard', '先用一两句话开场'],
  ['concise', '在发起第一次工具调用之前先输出一句简短可见的文字回应'],
] as const

class CommentaryAdapter extends LlmAdapter {
  private first = true

  async * stream(options: GenerateOptions): AsyncIterable<StreamChunk> {
    if (this.first) {
      this.first = false
      const id = 'commentary-check' as ToolCallId
      const name = 'read'
      const args = JSON.stringify({ file_path: 'progress.txt' })
      const text = 'Checking the configuration.'
      yield { type: 'block-start', index: 0, blockType: 'text' }
      yield { type: 'text-delta', index: 0, text }
      yield { type: 'block-end', index: 0, block: { type: 'text', text } }
      yield { type: 'block-start', index: 1, blockType: 'tool-call' }
      yield { type: 'tool-call-delta', index: 1, id, name, argumentsDelta: args }
      yield { type: 'block-end', index: 1, block: { type: 'tool-call', id, name, arguments: args } }
      yield { type: 'usage', usage: { inputTokens: 1, outputTokens: 1 } }
      yield { type: 'finish', reason: { kind: 'tool-calls' } }
      return
    }
    const latest = options.messages.findLast(message => message.source?.kind === 'runtime-context')
    const context = latest?.content.filter(block => block.type === 'text').map(block => block.text).join('\n') ?? ''
    const tier = TIER_MARKERS.find(([, marker]) => context.includes(marker))?.[0]
    const last = options.messages.at(-1)
    const quiet = last?.source?.kind === 'commentary-guidance'
      && last.content.some(block => block.type === 'text' && block.text.includes('省略进度文字'))
    const text = tier === undefined ? 'guidance disabled' : quiet ? 'quiet after tools' : `guidance ${tier}`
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
