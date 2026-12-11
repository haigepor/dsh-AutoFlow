/**
 * The recall control and the root confirmation dialog. The dialog lives in the
 * shell overlay so it survives a source Session being archived while the child
 * is opened.
 */
import { useCallback } from 'react'
import type { ObservableSnapshot } from '@deepseek-ai/dsh-client-store'
import type { ChatNode, ChatSnapshot } from '@deepseek-ai/dsh-client-ui-chat/client'
import type {} from '@deepseek-ai/dsh-client-ui-session/client'
import {
  Button, Checkbox, IconEditOutlineRegular, Modal, Tooltip,
} from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { MessageId } from '@deepseek-ai/dsh-llm/types'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { NS } from './locales.ts'
import css from './Rewind.module.css'

/** One message the user asked to recall. */
export interface RewindTarget {
  readonly sessionId: SessionId
  readonly messageId: MessageId
  readonly text: string
}

/** Entry-injected verb and in-flight store of the message action. */
export interface RetractActionInjected {
  hooks: {
    /** Sessions whose retraction is currently in flight. */
    inFlightIds: ObservableSnapshot<ReadonlySet<SessionId>>
  }
  /** Open the dialog for one durable message. */
  request: (target: RewindTarget) => void
}

/** Full props of one sent message's recall control. */
export type RetractActionProps = PropsRuntime<'conversation.chat.user-actions'>
  & InjectFace<RetractActionInjected> & PropsLocale<typeof NS>

/** Root dialog and notice inputs. */
export interface RecallDialogInjected {
  hooks: {
    target: ObservableSnapshot<RewindTarget | null>
    revertChanges: ObservableSnapshot<boolean>
    inFlightIds: ObservableSnapshot<ReadonlySet<SessionId>>
    failure: ObservableSnapshot<'tooOld' | 'noTurn' | 'revertUnavailable' | 'failed' | null>
  }
  setRevertChanges: (value: boolean) => void
  confirm: () => Promise<boolean>
  cancel: () => void
}

/** Full props of the root recall dialog. */
export type RecallDialogProps = PropsRuntime<'shell.overlay'>
  & InjectFace<RecallDialogInjected> & PropsLocale<typeof NS>

/**
 * Whether one message is among the newest five this Session itself sent.
 * Inherited history stops the backward walk: those Turns belong to the source
 * Session and cannot be recalled from the child.
 */
function isNewestOwnMessage(messageId: MessageId, snapshot: ChatSnapshot): boolean {
  const ids = new Set<MessageId>()
  for (let index = snapshot.order.length - 1; index >= 0 && ids.size < 5; index -= 1) {
    const key = snapshot.order[index]
    const node = key === undefined ? undefined : snapshot.nodes.get(key) as ChatNode | undefined
    if (node?.kind === 'inherited-history') break
    const data = node?.data as { messageId?: MessageId } | undefined
    if (node?.kind === 'user' && node.visibility === 'visible' && data?.messageId !== undefined) {
      ids.add(data.messageId)
    }
  }
  return ids.has(messageId)
}

/** Whether one message opens a Turn that has a completed prefix to fork from. */
function hasEarlierTurn(messageId: MessageId, snapshot: ChatSnapshot): boolean {
  const node = snapshot.nodes.values().find(candidate => candidate.kind === 'user'
    && (candidate.data as { messageId?: MessageId }).messageId === messageId) as ChatNode | undefined
  const location = node?.location
  return (location?.kind === 'turn' || location?.kind === 'step') && location.turn.turn > 1
}

/**
 * One message's recall control.
 * @param props - owner message, access, in-flight state, and locale.
 * @returns the control, or nothing when this message cannot be recalled.
 */
export function RetractAction({
  sessionId, messageId, text, readOnly, request, useInFlightIds, useAccess, useSessions, useChat, t,
}: RetractActionProps) {
  const allowed = useAccess('session/rewind')
  const origin = useSessions(snapshot => snapshot.byId[sessionId]?.origin)
  const ongoing = useInFlightIds(ids => ids.has(sessionId))
  const recent = useChat(snapshot => isNewestOwnMessage(messageId, snapshot) && hasEarlierTurn(messageId, snapshot))
  const onRequest = useCallback((): void => {
    void request({ sessionId, messageId, text })
  }, [messageId, request, sessionId, text])
  if (!allowed || origin === 'subagent' || origin === 'side' || readOnly === true || !recent) return null
  return (
    <Tooltip label={t('action')} side="bottom">
      <button
        type="button"
        className={css.action}
        aria-label={t('action')}
        disabled={ongoing}
        data-action-ongoing={ongoing || undefined}
        onClick={onRequest}
      >
        <IconEditOutlineRegular />
      </button>
    </Tooltip>
  )
}

/**
 * Root confirmation dialog and transient failure notice.
 * @param props - dialog state, actions, and locale.
 * @returns the dialog while a target is open and an active notice.
 */
export function RecallDialog({
  useTarget, useRevertChanges, useInFlightIds, useFailure,
  setRevertChanges, confirm, cancel, t,
}: RecallDialogProps) {
  const target = useTarget(value => value)
  const revertChanges = useRevertChanges(value => value)
  const inFlight = useInFlightIds(ids => target !== null && ids.has(target.sessionId))
  const failure = useFailure(value => value)
  const onConfirm = useCallback((): void => { void confirm() }, [confirm])
  return (
    <>
      <Modal
        open={target !== null}
        title={t('dialog.title')}
        description={t('dialog.description')}
        closeLabel={t('dialog.close')}
        onClose={cancel}
        className={css.dialog as string}
        footer={(
          <>
            <Button variant="outline" disabled={inFlight} onClick={cancel}>{t('dialog.cancel')}</Button>
            <Button variant="primary" disabled={inFlight} onClick={onConfirm}>
              {inFlight ? t('dialog.submitting') : t('dialog.confirm')}
            </Button>
          </>
        )}
      >
        <Checkbox
          checked={revertChanges}
          disabled={inFlight}
          modalAutofocus
          label={t('dialog.revert')}
          onChange={setRevertChanges}
        />
        <p className={css.hint}>{t('dialog.revertHint')}</p>
        {failure !== null && <p className={css.failure} role="alert">{t(`notice.${failure}`)}</p>}
      </Modal>
    </>
  )
}
