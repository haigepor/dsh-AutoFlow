/** Standalone host for a live native Conversation. */
import { useEffect, useState } from 'react'
import type { SessionReference } from '@deepseek-ai/dsh-api-session-controller/client'
import type { FactoryComponentPropsOf, PropsRenderFactories, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'

declare module '@deepseek-ai/dsh-api-session-controller/client' {
  interface SessionReferenceSourceMap {
    embeddedConversation: unknown
  }
}

/**
 * Retain and bind the exact Session only while the Conversation is open.
 * @param props - Session identity, presentation options, and scope bindings.
 * @returns the embedded Conversation once its Session reference is acquired.
 */
export function EmbeddedConversation({
  targetSessionId: sessionId, parent, requestId, turn, expandProcess, interactive, retain, SessionProvider, renderSlot,
}: FactoryComponentPropsOf<'conversation.embedded-session'>) {
  const [reference, setReference] = useState<SessionReference>()
  const parentSessionId = parent?.sessionId, mode = parent?.mode ?? 'unknown'
  useEffect(() => {
    const acquired = retain(parentSessionId === undefined ? sessionId : { parentSessionId, childSessionId: sessionId, mode })
    setReference(acquired)
    return () => { acquired.release() }
  }, [retain, sessionId, parentSessionId, mode])
  if (reference?.sessionId !== sessionId) return null
  return (
    <SessionProvider session={reference}>
      {renderSlot('conversation.embedded-session.body', {
        ...(requestId === undefined ? {} : { requestId }),
        ...(turn === undefined ? {} : { turn }),
        ...(expandProcess === undefined ? {} : { expandProcess }),
        ...(interactive === undefined ? {} : { interactive }),
      })}
    </SessionProvider>
  )
}

/**
 * Render shared Conversation content within the retained Session scope.
 * @param props - presentation options and Component Factory renderer.
 * @returns the native transcript or interactive Conversation content.
 */
export function EmbeddedConversationBody({
  requestId, turn, expandProcess, interactive, renderFactorySlot, onWorkspaceSelected,
}: PropsRuntime<'conversation.embedded-session.body'> & PropsRenderFactories) {
  const focus = {
    ...(requestId === undefined ? {} : { requestId }),
    ...(turn === undefined ? {} : { turn }),
    ...(expandProcess === undefined ? {} : { expandProcess }),
  }
  return renderFactorySlot('conversation.content', {
    variant: 'embedded', phase: 'active', hero: false, onWorkspaceSelected,
    ...(interactive ? { focus } : { readOnly: focus }),
  })
}
