/** The registered entry keeps chunk failures local and leaves the live workbench stores mounted. */
import * as React from 'react'
import * as ui from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { WorkbenchPageProps } from './lazy-workbench.tsx'
import { sharedPreviewLoader } from './preview-loader.ts'

let pending: Promise<React.ComponentType<WorkbenchPageProps>> | undefined

function loadWorkbench(): Promise<React.ComponentType<WorkbenchPageProps>> {
  pending ??= import('./lazy-workbench.tsx').then(module => module.createWorkbenchPage(sharedPreviewLoader.load)).catch(error => {
    pending = undefined
    throw error
  })
  return pending
}

/** @param props Existing workbench actions and injected read hooks. @returns Loading, retry, or the loaded workbench. */
export function WorkbenchEntry(props: WorkbenchPageProps): React.ReactNode {
  const [attempt, setAttempt] = React.useState(0)
  const [state, setState] = React.useState<{ kind: 'loading' } | { kind: 'failed' } | { kind: 'ready'; Page: React.ComponentType<WorkbenchPageProps> }>({ kind: 'loading' })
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
    return React.createElement(
      'div',
      { className: 'vc-entry-loading vc-entry-skeleton', role: 'status', 'aria-label': props.t('workbenchLoading') },
      React.createElement(
        'div',
        { className: 'vc-entry-skeleton-rail', 'aria-hidden': 'true' },
        React.createElement('span', { className: 'vc-skeleton-fill vc-entry-sk-brand' }),
        React.createElement('span', { className: 'vc-skeleton-fill vc-entry-sk-nav' }),
        React.createElement('span', { className: 'vc-skeleton-fill vc-entry-sk-nav' }),
        React.createElement('span', { className: 'vc-skeleton-fill vc-entry-sk-nav' }),
      ),
      React.createElement(
        'div',
        { className: 'vc-entry-skeleton-main', 'aria-hidden': 'true' },
        React.createElement('span', { className: 'vc-skeleton-fill vc-entry-sk-title' }),
        React.createElement('span', { className: 'vc-skeleton-fill vc-entry-sk-command' }),
        React.createElement(
          'div',
          { className: 'vc-entry-skeleton-grid' },
          ['e-1', 'e-2', 'e-3', 'e-4', 'e-5', 'e-6'].map(id => React.createElement(
            'div',
            { key: id, className: 'vc-entry-skeleton-card' },
            React.createElement('span', { className: 'vc-skeleton-fill vc-entry-sk-media' }),
            React.createElement('span', { className: 'vc-skeleton-fill vc-entry-sk-line' }),
            React.createElement('span', { className: 'vc-skeleton-fill vc-entry-sk-line-short' }),
          )),
        ),
      ),
    )
  }
  return React.createElement('div', { className: 'vc-entry-loading', role: 'alert' },
    React.createElement('p', null, props.t('workbenchLoadError')),
    React.createElement(ui.Button, { onClick() { setState({ kind: 'loading' }); setAttempt(value => value + 1) } }, props.t('retry')))
}
