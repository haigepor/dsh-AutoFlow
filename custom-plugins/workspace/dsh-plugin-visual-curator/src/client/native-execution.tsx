/** @jsxRuntime classic */
/** @jsx React.createElement */
/** @jsxFrag React.Fragment */
/** Native worker history at the existing batch entry; Host scheduling stays unchanged. */
import { brandString } from '@deepseek-ai/dsh-brand'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { HocShare, SlotMap, PropsLocale, PropsRenderFactories, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'
import type {} from '../shared/native-execution.ts'
import type { en } from './workbench-locale.ts'

type Props = PropsRuntime<'conversation.view.frame'> & HocShare<SlotMap['conversation.view.frame']> & PropsRenderFactories & PropsLocale<'visualCuratorEntry'>

declare module '@deepseek-ai/dsh-client-ui-slots/client' {
  interface LocaleNamespaceMap { visualCuratorEntry: keyof typeof en }
}

/** @param React Shared renderer. @returns Read-only native execution layer. */
export function createNativeExecution(React: typeof import('react')) {
  return function NativeExecution({ sessionId, view, readOnly, children, useProjection, useSession, renderFactorySlot, t }: Props) {
    const tasks = useProjection('visualCuratorBatchAgent')
    const parent = useSession(state => state.subagent)
    const workers = React.useMemo(() => tasks?.filter(task => task.childSessionId !== undefined && task.childSessionId !== sessionId) ?? [], [tasks, sessionId])
    const task = workers.find(task => task.status === 'claimed' || task.status === 'dispatched') ?? workers.at(-1)
    if (view !== 'chat' || readOnly || parent || tasks === undefined || tasks === null) return children
    return <section className="vc-native-execution" data-vc-native-execution={sessionId}>
      {task?.childSessionId === undefined ? <p className="vc-native-execution-empty" role="status">{t('nativeExecutionEmpty')}</p> :
        <div className="vc-native-execution-history" data-vc-native-worker={task.childSessionId}>
          {renderFactorySlot('conversation.embedded-session', {
            targetSessionId: brandString<SessionId>(task.childSessionId), parent: { sessionId, mode: 'unknown' },
            ...(task.turn === undefined ? {} : { turn: task.turn }), interactive: false, expandProcess: true,
          })}
        </div>}
    </section>
  }
}
