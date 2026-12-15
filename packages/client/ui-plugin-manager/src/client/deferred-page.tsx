/** Keep plugin controls registered while the management page loads on first use. */
import { DeferredView } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { PluginManagerPageProps } from './PluginManagerPage.tsx'

const loadPage = async () => (await import('./PluginManagerPage.tsx')).PluginManagerPage

let preloadingPage: Promise<unknown> | undefined

/** Preload the management page's lazy JS chunk in the background without issuing Host RPCs. */
export function preloadPluginManagerPage(): void {
  preloadingPage ??= loadPage().catch(() => { preloadingPage = undefined })
}

/**
 * Load the management page when its panel is mounted.
 * @param props - Plugin store, navigation, slots, actions, and localized copy.
 * @returns The management page or its retryable loading state.
 */
export function DeferredPluginManagerPage(props: PluginManagerPageProps) {
  return <DeferredView load={loadPage} viewProps={props} loadingLabel={props.t('loading')}
    errorLabel={props.t('viewLoadError')} retryLabel={props.t('retry')} />
}
