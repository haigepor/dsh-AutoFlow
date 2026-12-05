/** Subscription feedback stays mounted independently of the deferred settings page. */
import type { ReactNode } from 'react'
import { Toast } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { InjectFace } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { SubscriptionInjected } from './SubscriptionPage.tsx'
import { subscriptionFeedback } from './subscription-feedback.ts'

/**
 * Render transient operation feedback from an owner that outlives the settings page.
 * @param props - Shared notice source, localized copy, and dismissal callback.
 * @returns The current operation notice, or null.
 */
export function SubscriptionToast({ useSubscription, t, dismissNotice }: Pick<InjectFace<SubscriptionInjected>, 'useSubscription' | 't' | 'dismissNotice'>): ReactNode {
  const notice = useSubscription(value => value.notice)
  return notice === null ? null : <Toast key={notice.id} text={t(subscriptionFeedback[notice.code] ?? 'subscriptionErrorUnavailable')} {...notice.success ? { tone: 'success' as const } : {}} onDone={dismissNotice} />
}
