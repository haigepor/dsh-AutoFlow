/** Root-scoped controller for the right Sidebar's Session content. */
import { useLayoutEffect } from 'react'
import type { HostObservable, InjectFace, PropsRenderSlots, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { SessionReference } from '@deepseek-ai/dsh-api-session-controller/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { SidebarSessionViewSnapshot } from '../session-views.ts'
import type {} from '../contract/slots.ts'
import { isAutoFullscreen } from './SidebarRight.tsx'
import css from './SidebarRight.module.css'

/** Root-only retained Session targets, their committed mount lifetimes, and the frame width rule. */
export interface RightbarRootInjected {
  readonly hooks: {
    readonly views: HostObservable<readonly SidebarSessionViewSnapshot[]>
    readonly mountedSession: HostObservable<SessionId | undefined>
  }
  readonly mountView: (reference: SessionReference) => () => void
  readonly commitViews: (references: readonly SessionReference[]) => void
  /**
   * Record whether the frame width the column renders at presents an expanded panel fullscreen automatically.
   *
   * The fullscreen command reads the latest report: while it holds, the command
   * closes the panel instead of switching its recorded mode. The registration
   * reads it for the presentation of the next Session that comes on screen.
   * @param autoFullscreen - whether the frame is narrower than the automatic fullscreen width.
   */
  readonly reportAutoFullscreen: (autoFullscreen: boolean) => void
}

type RootProps = PropsRuntime<'rightbar'> & PropsRenderSlots<'rightbar.session'> & InjectFace<RightbarRootInjected>

function SessionView({ view, visible, SessionProvider, renderSlot, mountView, width, viewportWidth, canShow }:
  Pick<RootProps, 'SessionProvider' | 'renderSlot' | 'mountView' | 'width' | 'viewportWidth' | 'canShow'>
  & { readonly view: SidebarSessionViewSnapshot; readonly visible: boolean }) {
  useLayoutEffect(() => mountView(view.reference), [mountView, view.reference])
  const active = visible && view.selected
  return <div className={css.session} hidden={!active} data-sidebar-right-session={view.sessionId}>
    <SessionProvider session={view.reference}>
      {renderSlot('rightbar.session', { width, viewportWidth, canShow, active, retainTab: view.retainTab })}
    </SessionProvider>
  </div>
}

/**
 * Keep independent Session subtrees and hide those outside the selected Conversation.
 * @param props - frame geometry, view targets and the authorized Session renderer.
 * @returns the foreground and retained background Sidebars.
 */
export function RightbarRoot({ useMountedSession, useViews, commitViews, reportAutoFullscreen, ...props }: RootProps) {
  const mountedSession = useMountedSession(value => value)
  const views = useViews(value => value)
  useLayoutEffect(() => { commitViews(views.map(view => view.reference)) }, [commitViews, views])
  const autoFullscreen = isAutoFullscreen(props.viewportWidth)
  useLayoutEffect(() => { reportAutoFullscreen(autoFullscreen) }, [reportAutoFullscreen, autoFullscreen])
  return <>{views.map(view => <SessionView key={view.sessionId} {...props} view={view} visible={mountedSession === view.sessionId} />)}</>
}
