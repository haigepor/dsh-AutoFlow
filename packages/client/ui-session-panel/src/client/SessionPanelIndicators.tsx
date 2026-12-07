/** Shared rendering seat for lightweight overview status contributions. */
import type { ReactNode } from 'react'
import type { SessionPanelIndicatorsProps } from './slots.ts'

/**
 * Render status badges or compact summaries with the same registered contributors.
 * @param props - presentation mode and the indicator child slot.
 * @returns contributed status content.
 */
export function SessionPanelIndicators({ panelShown, summary = false, renderSlot }: SessionPanelIndicatorsProps): ReactNode {
  return renderSlot('conversation.session.panel.indicator', { panelShown, summary })
}
