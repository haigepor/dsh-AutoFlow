/** Package-local view loading with localized failure recovery and unmount ownership. */
import { createElement, useEffect, useRef, useState, type ComponentType, type ReactNode } from 'react'
import { Button } from './Button.tsx'
import { StateDot } from './StateDot.tsx'
import css from './DeferredView.module.css'

/** A deferred component, its current props, and carrier-owned localized feedback. */
export interface DeferredViewProps<P extends object> {
  /** Stable loader; called for an unresolved mount or an explicit retry. */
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
  const [state, setState] = useState<ViewState<P> & { load: typeof load; attempt: number }>({ status: 'loading', load, attempt })
  const settled = useRef<{ load: typeof load; attempt: number } | undefined>(undefined)
  useEffect(() => {
    if (settled.current?.load === load && settled.current.attempt === attempt) return
    settled.current = undefined
    let cancelled = false
    setState({ status: 'loading', load, attempt })
    void Promise.resolve().then(load).then((component) => {
      if (cancelled) return
      settled.current = { load, attempt }
      setState({ status: 'ready', component, load, attempt })
    }, (error: unknown) => {
      if (cancelled) return
      settled.current = { load, attempt }
      console.error(error)
      setState({ status: 'failed', load, attempt })
    })
    return () => { cancelled = true }
  }, [load, attempt])

  const current = state.load === load && state.attempt === attempt ? state : { status: 'loading' as const }
  switch (current.status) {
    case 'loading':
      return <div className={css.placeholder} role="status" aria-label={loadingLabel}><StateDot state="ongoing" size={24} /></div>
    case 'failed':
      return <div className={css.placeholder} role="alert"><span className={css.error}>{errorLabel}</span>
        <Button size="sm" variant="outline" onClick={() => { setAttempt(value => value + 1) }}>{retryLabel}</Button></div>
    case 'ready':
      return createElement(current.component, viewProps)
    /* v8 ignore next -- every current view state is handled above */
    default:
      return assertNever(current)
  }
}
