/** Session header entry that shows or hides the Session panel. */
import { useCallback, useId, useEffect, type ReactNode } from 'react'
import { Button, IconFlatListOutlineRegular, Tooltip } from '@deepseek-ai/dsh-client-ui-primitives/client'
import { panelElementId, toggleElementId } from './element-ids.ts'
import type { SessionPanelToggleProps } from './slots.ts'
import { presentationOf } from './visibility.ts'
import css from './SessionPanelToggle.module.css'

/**
 * Render the panel toggle, or nothing for a subagent Session, which has no overview to show.
 * @param props - Session values, the room to dock, shared visibility, the toggle action, and copy.
 * @returns the header entry, or null for a subagent Session.
 */
export function SessionPanelToggle(props: SessionPanelToggleProps): ReactNode {
  const addressedChild = props.useSession(snapshot => snapshot.subagent !== null)
  const listedChild = props.useSessions(state => state.byId[props.sessionId]?.origin === 'subagent')
  if (addressedChild || listedChild) return null
  return <RootSessionPanelToggle {...props} />
}

/**
 * Render the toggle. Its accessible name is the panel name followed by the
 * text of any indicator; the pressed state says whether the overview is visible.
 * While no Conversation body shows the Session, the toggle is unavailable.
 */
function RootSessionPanelToggle({
  sessionId, watchIsland, useDockable, useVisibility, toggle, renderFactorySlot, t,
}: SessionPanelToggleProps): ReactNode {
  useEffect(() => watchIsland(sessionId), [watchIsland, sessionId])
  const dockable = useDockable(entries => entries.get(sessionId))
  const shown = useVisibility(visibility => !visibility.hidden)
  const panelShown = useVisibility((visibility) => {
    const presentation = presentationOf(dockable === true, visibility)
    return dockable !== undefined && presentation === 'docked'
  })
  const available = dockable !== undefined
  const fits = dockable === true
  const open = available && fits && shown
  const label = !available
    ? t('toggle.unavailable')
    : fits ? t(open ? 'toggle.hide' : 'toggle.show') : t('toggle.noRoom')
  const nameId = useId()
  const togglePanel = useCallback(() => {
    if (available && fits) toggle(sessionId)
  }, [available, fits, toggle, sessionId])
  const indicatorsId = useId()
  return (
    <Tooltip label={label} side="bottom" delayMs={500}>
      <Button
        size="sm"
        id={toggleElementId(sessionId)}
        className={css.trigger}
        aria-pressed={open}
        aria-controls={open ? panelElementId(sessionId) : undefined}
        aria-disabled={available && fits ? undefined : true}
        // The name and the indicators' text join with a space, as the referenced elements of a label do.
        aria-labelledby={`${nameId} ${indicatorsId}`}
        data-session-panel-toggle=""
        onClick={togglePanel}
      >
        <IconFlatListOutlineRegular size={16} />
        <span id={nameId} className={css.name}>{t('panel.name')}</span>
        <span id={indicatorsId} className={css.indicators}>
          {renderFactorySlot('conversation.session.panel.indicators', { panelShown })}
        </span>
      </Button>
    </Tooltip>
  )
}
