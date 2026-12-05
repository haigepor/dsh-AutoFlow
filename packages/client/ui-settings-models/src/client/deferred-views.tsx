/** Model settings retain their controllers while editors load only for visible outlets. */
import { DeferredView } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { InjectFace } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { ModelsSectionInjected, ModelsSectionProps } from './ModelsSection.tsx'
import type { ProviderEditorProps } from './ProviderEditor.tsx'
import type { SubscriptionInjected } from './SubscriptionPage.tsx'

const loadModels = async () => (await import('./ModelsSection.tsx')).ModelsSection
const loadSubscription = async () => (await import('./SubscriptionPage.tsx')).SubscriptionPage
const loadProvider = async () => (await import('./ProviderEditor.tsx')).ProviderEditor

/**
 * Load model settings when the section is mounted.
 * @param props - Registered model settings inject face and child-slot outlets.
 * @returns Model settings or its retryable loading state.
 */
export function DeferredModelsSection(props: ModelsSectionProps & InjectFace<ModelsSectionInjected>) {
  return <DeferredView load={loadModels} viewProps={props} loadingLabel={props.t('loading')}
    errorLabel={props.t('viewLoadError')} retryLabel={props.t('retry')} />
}

/**
 * Load subscription management when its section is mounted.
 * @param props - Retained subscription controller callbacks, snapshot, and localized copy.
 * @returns Subscription management or its retryable loading state.
 */
export function DeferredSubscriptionPage(props: InjectFace<SubscriptionInjected>) {
  return <DeferredView load={loadSubscription} viewProps={props} loadingLabel={props.t('loading')}
    errorLabel={props.t('viewLoadError')} retryLabel={props.t('retry')} />
}

/**
 * Load the provider editor only when onboarding displays its credential form.
 * @param props - Provider identity, schema, credential operations, and localized copy.
 * @returns The provider editor or its retryable loading state.
 */
export function DeferredProviderEditor(props: ProviderEditorProps) {
  return <DeferredView load={loadProvider} viewProps={props} loadingLabel={props.t('loading')}
    errorLabel={props.t('viewLoadError')} retryLabel={props.t('retry')} />
}
