import { useEffect } from 'react'
import type { ConversationSessionSlotProps } from '../contract/slots.ts'
import { conversationPhase } from '../contract/snapshot.ts'
import { resolveActiveView } from '../view-selection.ts'
import { restoredViewRequest } from '../stores.ts'
import css from './ConversationRoot.module.css'

/**
 * Renders the active Session view inside the resident scrollport and keeps
 * the input draft persisted while blank Hero chrome is visible.
 * The root's data-conversation-active-view identifies the resolved View for adjacent body chrome.
 * @param props - Strict Session input/store, view ledger, and render shares.
 * @returns the active view area, or null while the Session remains blank.
 */
export function DefaultConversationViews({
  view, focus, readOnly, useSession, useConversation, useConversationViews, inputActions, useStore, actions,
  renderSlot, bindDraftPersistence, openView, useInspectCall, useInspectRequest,
}: ConversationSessionSlotProps) {
  const tabs = useConversationViews(value => value)
  const inspectCall = useInspectCall(value => value)
  const inspectRequest = useInspectRequest(value => value)
  const selectedId = useStore(s => s.view)
  const active = resolveActiveView(tabs, selectedId)
  const session = useSession(s => s)
  const conversation = useConversation(s => s)
  const viewRequest = useStore(s => restoredViewRequest(s.viewRequest))
  const editable = readOnly === undefined

  useEffect(() => {
    if (!editable) return
    const unbindDraftPersistence = bindDraftPersistence(actions.setDraft)
    inputActions.persistDraft()
    return () => { unbindDraftPersistence() }
    // The Session input owns content before this persistence writer is attached.
  }, [inputActions, editable])

  if (editable && session.blank && conversationPhase(session, conversation) === 'blank') return null
  const viewId = view ?? active?.id
  return (
    <div className={css.viewArea} data-conversation-active-view={viewId}>
      {viewId !== undefined && renderSlot('conversation.view.frame', { view: viewId, readOnly: !editable }, { children: renderSlot('conversation.view', {
        inspectCall: editable ? inspectCall : undefined,
        inspectRequest: editable ? inspectRequest : undefined,
        viewRequest: editable ? viewRequest : null,
        focus,
        readOnly,
        openView,
        completeViewRequest: actions.completeViewRequest,
      }, { only: viewId }) })}
    </div>
  )
}
