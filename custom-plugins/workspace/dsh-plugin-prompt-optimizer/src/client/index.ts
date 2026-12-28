/** Browser entry: mounts the Optimize prompt button in `conversation.input.overlay`. */
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-client-ui-slots/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'
import { PromptOptimizerButton } from './PromptOptimizerButton.tsx'
import styles from './styles.css'

export const name = 'prompt-optimizer'

export const inject = ['slots']

const STYLE_ID = 'dsh-plugin-prompt-optimizer-styles'

function mountStyles(): () => void {
  if (typeof document === 'undefined') return () => {}
  let el = document.getElementById(STYLE_ID)
  if (el === null) {
    el = document.createElement('style')
    el.id = STYLE_ID
    el.textContent = styles
    document.head.appendChild(el)
  }
  return () => { el.remove() }
}

/** Register the composer corner button and its scoped stylesheet. */
export function apply(ctx: Context): void {
  ctx.effect(() => mountStyles(), 'dsh-plugin-prompt-optimizer: styles')
  ctx.effect(
    () => ctx.slots.inject('conversation.input.overlay', () => ctx.slots.register({
      name: 'conversation.input.overlay',
      id: 'prompt-optimizer',
      order: 10,
    }, PromptOptimizerButton)),
    'dsh-plugin-prompt-optimizer: slot',
  )
}
