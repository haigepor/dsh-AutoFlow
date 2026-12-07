/**
 * Running-indicator choice for the Session sidebar rows. The preferred treatment
 * is a durable theme setting, so the presenter publishes it on `body` as
 * `data-ds-session-loader`; rows follow that attribute rather than importing the
 * theme service, which keeps them in the zero-Cordis primitives plane.
 */
import { useSyncExternalStore } from 'react'
import type { StateDotLoaderVariant } from '@deepseek-ai/dsh-client-ui-primitives/client'

/** Attribute carrying the selected treatment (the dataset name of `dsSessionLoader`). */
const LOADER_ATTRIBUTE = 'data-ds-session-loader'

/** Treatments a row may render, in settings order. */
const LOADER_STYLES: readonly StateDotLoaderVariant[] = ['orbit', 'drive', 'dots', 'surfer', 'ring']

/** Treatment used before a presenter writes the attribute, and for an unrecognized value. */
const FALLBACK_LOADER: StateDotLoaderVariant = 'orbit'

const listeners = new Set<() => void>()
let observer: MutationObserver | undefined

/** Read the published treatment, falling back for a documentless run or an unknown value. */
function readLoader(): StateDotLoaderVariant {
  /* v8 ignore next -- needs a documentless run (node e2e booting the client tree) */
  if (typeof document === 'undefined') return FALLBACK_LOADER
  const value = document.body.dataset.dsSessionLoader
  return LOADER_STYLES.find(style => style === value) ?? FALLBACK_LOADER
}

/**
 * Subscribe to later presenter writes with one shared observer.
 * @param listener - Hook callback re-running after the attribute changes.
 * @returns the unsubscribe function.
 */
function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  let active = observer
  if (active === undefined) {
    active = new MutationObserver(() => { for (const notify of listeners) notify() })
    active.observe(document.body, { attributes: true, attributeFilter: [LOADER_ATTRIBUTE] })
    observer = active
  }
  return () => {
    listeners.delete(listener)
    if (listeners.size > 0) return
    active.disconnect()
    observer = undefined
  }
}

/**
 * Read the Session sidebar's running-indicator treatment.
 * @returns the selected pixel-grid pattern, or `ring` for the circular spinner.
 */
export function useSessionLoaderStyle(): StateDotLoaderVariant {
  return useSyncExternalStore(subscribe, readLoader, readLoader)
}
