/** @jsxRuntime classic */
/** @jsx React.createElement */
/** Operation notices stay available while the canvas implementation is unloaded. */
import type { CanvasWorkbenchProps } from './canvas-workbench.tsx'

/** @param React Shared application React. @param ui Shared controls. @returns The persistent canvas notice component. */
export function createCanvasNotice(React: typeof import('react'), ui: typeof import('@deepseek-ai/dsh-client-ui-primitives/client')) {
  return function Notice({ useWorkspace, actions, t }: Pick<CanvasWorkbenchProps, 'useWorkspace' | 'actions' | 't'>) {
    const state = useWorkspace(), notice = state.notice
    if (!notice) return null
    const values = { count: String(state.history?.limits.maxImages ?? ''), size: String((state.history?.limits.maxImageBytes ?? 0) / 1024 ** 2), total: String((state.history?.limits.maxUploadBytes ?? 0) / 1024 ** 2), ...notice.values }
    const text = Object.entries(values).reduce((message, [key, value]) => message.replaceAll(`{${key}}`, value), t(notice.key))
    const action = notice.action
    return <ui.Toast key={notice.sequence} text={text} {...(notice.success ? { tone: 'success' as const } : {})} {...(action ? { actions: [{ label: t(action.kind === 'node' ? 'canvas.locate' : 'canvas.openCanvas'), onClick: () => { void actions.noticeAction(action) } }] } : {})} onDone={actions.clearNotice} />
  }
}
