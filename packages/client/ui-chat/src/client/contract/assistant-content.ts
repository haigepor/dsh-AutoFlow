import type { TextBlockPhase } from '@deepseek-ai/dsh-llm/types'
import type { AssistantBlock } from '@deepseek-ai/dsh-client-ui-conversation/client'

/**
 * Test whether Assistant blocks contain a user-facing reply rather than only
 * reasoning or Tool-call protocol material.
 * @param blocks - Assistant content blocks.
 * @returns whether the blocks contain visible reply content.
 */
export function hasAssistantReplyContent(blocks: readonly AssistantBlock[]): boolean {
  return blocks.some((block) => {
    if (block.kind === 'reasoning' || block.kind === 'tool-call') return false
    if (block.kind === 'text') return block.text.trim() !== ''
    return true
  })
}

/**
 * Resolve an explicit protocol delivery phase carried by visible text blocks.
 * Returns `'final_answer'` whenever any non-empty text block is marked final;
 * returns `'commentary'` when every non-empty text block is explicitly marked
 * commentary (and no non-text reply block such as an image is present);
 * otherwise returns `undefined` so callers fall back to step/tool heuristics.
 * @param blocks - Assistant content blocks.
 * @returns explicit message phase, or `undefined` when unannotated.
 */
export function assistantReplyPhase(blocks: readonly AssistantBlock[]): TextBlockPhase | undefined {
  let hasVisibleText = false
  let allCommentary = true
  let hasOtherReply = false
  for (const block of blocks) {
    if (block.kind === 'reasoning' || block.kind === 'tool-call') continue
    if (block.kind === 'text') {
      if (block.text.trim() === '') continue
      hasVisibleText = true
      if (block.phase === 'final_answer') return 'final_answer'
      if (block.phase !== 'commentary') allCommentary = false
      continue
    }
    hasOtherReply = true
  }
  return hasVisibleText && allCommentary && !hasOtherReply ? 'commentary' : undefined
}
