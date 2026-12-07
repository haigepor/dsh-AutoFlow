/** The outcome banner a finished install or update shows, shared by both dialogs. */

import type { ReactNode } from 'react'
import { IconCheckCircleFillRegular, IconWarningOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives/client'
import css from './PluginManagerPage.module.css'

/** Shows one settled outcome line with the tone's leading glyph.
 * @param props Outcome tone and the already localized message.
 * @returns A live status banner whose glyph matches the tone.
 */
export function ResultNotice({ tone, children }: {
  /** `success` confirms the requested change; `warn` reports a completed run that still needs attention. */
  readonly tone: 'success' | 'warn'
  readonly children: ReactNode
}): ReactNode {
  return (
    <div className={tone === 'warn' ? css.resultWarn : css.result} role="status">
      {tone === 'warn'
        ? <IconWarningOutlineRegular size={16} className={css.resultIcon} aria-hidden="true" />
        : <IconCheckCircleFillRegular size={16} className={css.resultIcon} aria-hidden="true" />}
      <p className={css.resultText}>{children}</p>
    </div>
  )
}
