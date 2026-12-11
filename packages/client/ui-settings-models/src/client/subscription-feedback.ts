/** Localized subscription operation results shared by the page and its persistent notice. */
import type { ModelsKey } from './locales.ts'

/** Known account and catalog results; unknown codes use the unavailable message. */
export const subscriptionFeedback: Readonly<Record<string, ModelsKey>> = {
  CONNECTED: 'subscriptionNoticeConnected', SAVED: 'subscriptionNoticeSaved', REMOVED: 'subscriptionNoticeRemoved', REFRESHED: 'subscriptionNoticeRefreshed', ACTIVATED: 'subscriptionNoticeActivated',
  INVALID_RESPONSE: 'subscriptionErrorInvalid', REVISION_CONFLICT: 'subscriptionErrorConflict', INVALID_STATE: 'subscriptionErrorState', INVALID_CALLBACK: 'subscriptionErrorState',
  LOGIN_EXPIRED: 'subscriptionErrorExpired', LOGIN_NOT_FOUND: 'subscriptionErrorExpired', LOGIN_IDENTITY_REQUIRED: 'subscriptionErrorIdentity', INVALID_TOKEN: 'subscriptionErrorIdentity',
  ACCOUNT_NOT_FOUND: 'subscriptionErrorMissing', LOGIN_FAILED: 'subscriptionErrorLogin', TOKEN_EXCHANGE_FAILED: 'subscriptionErrorLogin', AUTHORIZATION_DECLINED: 'subscriptionErrorLogin',
  DIRECTORY_REFRESH_FAILED: 'subscriptionErrorDirectory', ACCOUNT_RELOGIN_REQUIRED: 'subscriptionNeedsLogin',
  MODELS_SAVED: 'subscriptionNoticeModelsSaved', MODEL_NOT_AVAILABLE: 'subscriptionModelError', INVALID_IMAGE_MODEL: 'subscriptionModelError',
  CATALOG_UPDATE_REQUIRED: 'subscriptionCatalogUpgrade',
  QUOTA_REFRESH_FAILED: 'subscriptionQuotaFailed',
  RESET_APPLIED: 'subscriptionResetApplied',
  RESET_NOTHING_TO_RESET: 'subscriptionResetNothing',
  RESET_NO_CREDIT: 'subscriptionResetNoCredit',
  RESET_ALREADY_REDEEMED: 'subscriptionResetAlreadyRedeemed',
  RESET_HTTP_FAILED: 'subscriptionResetFailed',
  RESET_STORAGE_FAILED: 'subscriptionResetStorageFailed',
  RESET_CREDITS_READ_FAILED: 'subscriptionResetFailed',
  RESET_INVALID_RESPONSE: 'subscriptionErrorInvalid',
}
