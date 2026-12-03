/** Recorded Turn triggers and compact manual-continuation receipts. */
import { useId, useState, type ComponentType } from 'react'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import {
  AnimatedCollapse, IconAgentPresetOutlineRegular, IconClockOutlineRegular, IconBranchOutlineRegular,
  IconChevronDownOutlineRegular, IconContextInjectionOutlineRegular, IconCordisPluginOutlineRegular,
  IconGoalOutlineRegular, IconGlobeOutlineRegular, IconPaperPlaneOutlineRegular, IconQueueOutlineRegular,
  IconUsersOutlineRegular, IconPlayOutlineRegular, type IconProps,
} from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { ChatNodeViewProps } from '../contract/slots.ts'
import { formatMessageClock } from './message-chrome.ts'
import { NoticeBody } from './ContextBody.tsx'
import { turnTriggerDetails, type TurnTriggerIcon } from './turn-trigger.ts'
import css from './TurnTriggerNodeView.module.css'

const TRIGGER_ICONS: Record<TurnTriggerIcon, ComponentType<IconProps>> = {
  continue: IconPlayOutlineRegular,
  request: IconContextInjectionOutlineRegular,
  goal: IconGoalOutlineRegular,
  agent: IconPaperPlaneOutlineRegular,
  team: IconAgentPresetOutlineRegular,
  subagent: IconUsersOutlineRegular,
  github: IconBranchOutlineRegular,
  webhook: IconGlobeOutlineRegular,
  schedule: IconClockOutlineRegular,
  job: IconQueueOutlineRegular,
  plugin: IconCordisPluginOutlineRegular,
}

/** Render an expandable separator at the recorded trigger's original transcript position. */
export function TurnTriggerNodeView({ node, t, useSessions, inputNotifications }: Pick<ChatNodeViewProps<'turn-trigger'>, 'node' | 't' | 'useSessions' | 'inputNotifications'>) {
  const [open, setOpen] = useState(false)
  const bodyId = useId()
  const details = turnTriggerDetails(node.data)
  const senderTitle = useSessions(snapshot => details.senderSessionId === undefined
    ? undefined : snapshot.byId[brandString<SessionId>(details.senderSessionId)]?.displayTitle)
  const TriggerIcon = TRIGGER_ICONS[details.icon]
  if (details.compact) return (
    <div className={css.continuation} data-generation-continuation>
      <span className={css.icon} aria-hidden><TriggerIcon size={14} /></span>
      <span>{t(details.title)}</span>
    </div>
  )
  const date = new Date(node.data.time)
  const time = formatMessageClock(node.data.time, t)
  return (
    <section className={css.root} data-turn-trigger>
      <button className={css.header} data-turn-trigger-separator type="button" aria-expanded={open} aria-controls={bodyId} onClick={() => { setOpen(!open) }}>
        <span className={css.icon} aria-hidden><TriggerIcon size={14} /></span>
        <span className={css.title}>{senderTitle === undefined || inputNotifications && inputNotifications.length > 1 ? null : <>{senderTitle}<span aria-hidden> · </span></>}{inputNotifications !== undefined && inputNotifications.length > 1 ? t(inputNotifications.some(notice => turnTriggerDetails(notice.data).title !== 'message.trigger.request') ? 'message.contextInjection.group' : 'message.trigger.requests', { count: inputNotifications.length }) : t(details.title)}</span>
        <time className={css.time} dateTime={date.toISOString()}>{time}</time>
        <IconChevronDownOutlineRegular size={12} className={open ? css.openChevron : css.chevron} />
      </button>
      <AnimatedCollapse open={open} id={bodyId}>
        <div className={css.body}>
          <p className={css.explanation}>{t('message.trigger.explanation')}</p>
          {senderTitle !== undefined && <p className={css.fullTitle}>{senderTitle}</p>}
          <div className={css.content}>{inputNotifications === undefined
            ? <NoticeBody content={node.data.content} source={node.data.source} t={t} />
            : inputNotifications.map(notice => <section key={notice.key} className={css.detail} data-turn-trigger-detail={notice.data.seq}
              {...notice.key === node.key ? {} : { 'data-chat-node-key': notice.key, 'data-chat-anchor-key': notice.key }}>
              <time dateTime={new Date(notice.data.time).toISOString()}>{formatMessageClock(notice.data.time, t)}</time>
              <NoticeBody content={notice.data.content} source={notice.data.source} t={t} />
            </section>)}</div>
        </div>
      </AnimatedCollapse>
    </section>
  )
}
