/** Lightweight entry wrapper that loads the AFP workbench chunk on demand with retry support. */
import * as React from 'react'
import * as ui from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { AfpWorkbenchPageProps } from './lazy-workbench.tsx'

let pending: Promise<React.ComponentType<AfpWorkbenchPageProps>> | undefined

function loadWorkbench(): Promise<React.ComponentType<AfpWorkbenchPageProps>> {
  pending ??= import('./lazy-workbench.tsx').then(module => module.createWorkbenchPage()).catch(error => {
    pending = undefined
    throw error
  })
  return pending
}

/** @param props Shared AFP workbench store, locale and configuration form. @returns Loading, retry or mounted workbench. */
export function WorkbenchEntry(props: AfpWorkbenchPageProps): React.ReactNode {
  const [attempt, setAttempt] = React.useState(0)
  const [state, setState] = React.useState<
    { kind: 'loading' } | { kind: 'failed' } | { kind: 'ready'; Page: React.ComponentType<AfpWorkbenchPageProps> }
  >({ kind: 'loading' })

  React.useEffect(() => {
    let mounted = true
    void loadWorkbench().then(Page => {
      if (mounted) setState({ kind: 'ready', Page })
    }, () => {
      if (mounted) setState({ kind: 'failed' })
    })
    return () => { mounted = false }
  }, [attempt])

  if (state.kind === 'ready') return React.createElement(state.Page, props)
  if (state.kind === 'loading') {
    return React.createElement('div', { className: 'afp-entry-loading', role: 'status', 'aria-label': props.t('workbenchLoading') },
      React.createElement(ui.StateDot, { state: 'ongoing' }))
  }
  return React.createElement('div', { className: 'afp-entry-loading', role: 'alert' },
    React.createElement('p', null, props.t('workbenchLoadError')),
    React.createElement(ui.Button, {
      onClick() { setState({ kind: 'loading' }); setAttempt(value => value + 1) },
    }, props.t('retry')))
}
