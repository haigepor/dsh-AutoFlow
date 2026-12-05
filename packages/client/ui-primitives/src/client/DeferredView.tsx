/** Package-local view loading with localized failure recovery and unmount ownership. */
import { createElement, useEffect, useState, type ComponentType, type ReactNode } from 'react'
import { Button } from './Button.tsx'
import { StateDot } from './StateDot.tsx'
import css from './DeferredView.module.css'

/** A deferred component, its current props, and carrier-owned localized feedback. */
export interface DeferredViewProps<P extends object> {
  /** Stable loader; called when mounted and again after an explicit retry. */
  readonly load: () => Promise<ComponentType<P>>
  readonly viewProps: P
  readonly loadingLabel: string
  readonly errorLabel: string
  readonly retryLabel: string
}

type ViewState<P extends object> =
  | { status: 'loading' }
  | { status: 'failed' }
  | { status: 'ready'; component: ComponentType<P> }

/* v8 ignore next 3 -- closed-union backstop */
function assertNever(value: never): never {
  throw new Error(`Unexpected deferred view state: ${String(value)}`)
}

/**
 * Load a view only while its outlet is mounted; pending imports do not update a departed outlet.
 * @param props - Stable loader, current component props, and localized loading, error, and retry labels.
 * @returns The loaded view, a spinner, or a retryable load failure.
 */
export function DeferredView<P extends object>({ load, viewProps, loadingLabel, errorLabel, retryLabel }: DeferredViewProps<P>): ReactNode {
  const [attempt, setAttempt] = useState(0)
  const [state, setState] = useState<ViewState<P>>({ status: 'loading' })
  useEffect(() => {
    let cancelled = false
    setState({ status: 'loading' })
    void Promise.resolve().then(load).then((component) => {
      if (!cancelled) setState({ status: 'ready', component })
    }, (error: unknown) => {
      if (cancelled) return
      console.error(error)
      setState({ status: 'failed' })
    })
    return () => { cancelled = true }
  }, [load, attempt])

  switch (state.status) {
    case 'loading':
      return <div className={css.placeholder} role="status" aria-label={loadingLabel}><StateDot state="ongoing" size={24} /></div>
    case 'failed':
      return <div className={css.placeholder} role="alert"><span className={css.error}>{errorLabel}</span>
        <Button size="sm" variant="outline" onClick={() => { setAttempt(value => value + 1) }}>{retryLabel}</Button></div>
    case 'ready':
      return createElement(state.component, viewProps)
    /* v8 ignore next -- every current view state is handled above */
    default:
      return assertNever(state)
  }
}
