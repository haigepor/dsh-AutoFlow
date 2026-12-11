/** Codex rate-limit reset credits protocol and automatic reset policy, aligned with Magpie codex_resets.go / codex_autoreset.go / codex_expiring.go. */
import { z } from 'zod'
import type { AccountUsage, ResetOutcome, ResetUseRecord } from '../../shared/accounts.ts'
import { readBoundedJson } from './json.ts'
import { AccountError } from './record.ts'

const creditItemSchema = z.object({
  id: z.string(),
  reset_type: z.string().optional(),
  status: z.string(),
  granted_at: z.string().optional(),
  expires_at: z.string().nullable().optional(),
})

const creditsWireSchema = z.object({
  available_count: z.number().int().nonnegative().optional(),
  credits: z.array(creditItemSchema).max(4096),
})

const consumeWireSchema = z.object({
  code: z.enum(['reset', 'nothing_to_reset', 'no_credit', 'already_redeemed']),
  windows_reset: z.number().int().nonnegative().optional(),
})

/** One available reset credit parsed from `/wham/rate-limit-reset-credits`. Never expose `id` over RPC. */
export interface AvailableResetCredit {
  readonly id: string
  /** Epoch milliseconds when the credit expires, or null when it never expires. */
  readonly expiresAt: number | null
}

/** Reset-policy timing knobs, supplied from validated plugin configuration. */
export interface AutoResetPolicy {
  /** How long before expiry an expiring reset is spent automatically (default 30 min). */
  readonly leadMs: number
  /** Skip weekly auto-reset if the week renews naturally within this duration and the credit outlasts it (0 = disabled). */
  readonly waitMs: number
}

/** Retention bounds for durable reset usage history (matching Magpie codex_resets_used.go). */
export const RESET_HISTORY_RETENTION_MS = 90 * 24 * 60 * 60 * 1000
export const RESET_HISTORY_MAX_ENTRIES = 50
export const RESET_HISTORY_VIEW_LIMIT = 5

/**
 * Parse and sort available reset credits: soonest-expiring first, never-expiring (`null`) last.
 * @param raw Bounded JSON from `GET /wham/rate-limit-reset-credits`.
 * @returns Available credits in spend order, or undefined when malformed.
 */
export function parseAvailableResetCredits(raw: unknown): readonly AvailableResetCredit[] | undefined {
  const parsed = creditsWireSchema.safeParse(raw)
  if (!parsed.success) return undefined
  const credits: AvailableResetCredit[] = []
  for (const item of parsed.data.credits) {
    if (item.status !== 'available' || item.id.length === 0) continue
    let expiresAt: number | null = null
    if (typeof item.expires_at === 'string' && item.expires_at.length > 0) {
      const ts = Date.parse(item.expires_at)
      if (Number.isFinite(ts)) expiresAt = ts
    }
    credits.push({ id: item.id, expiresAt })
  }
  credits.sort((a, b) => {
    if (a.expiresAt === null && b.expiresAt === null) return 0
    if (a.expiresAt === null) return 1
    if (b.expiresAt === null) return -1
    return a.expiresAt - b.expiresAt
  })
  return credits
}

/**
 * Determine whether the account's weekly quota window is exhausted.
 * Five-hour windows never trigger weekly auto-reset.
 * @param usage Current usage observation.
 * @param now Current clock in milliseconds.
 * @returns Epoch milliseconds when the exhausted weekly window renews, or undefined if not exhausted.
 */
export function weekUsedUpAt(usage: AccountUsage | undefined, now: number): number | undefined {
  if (usage === undefined) return undefined
  const windows = [usage.primary, usage.secondary].filter((w): w is NonNullable<typeof w> => w !== undefined)
  for (const w of windows) {
    const isWeekly = w.windowSeconds !== undefined ? w.windowSeconds >= 24 * 60 * 60 : w === usage.secondary
    if (isWeekly && w.usedPercent >= 100 && w.resetAt !== undefined && w.resetAt > now) {
      return w.resetAt
    }
  }
  return undefined
}

/**
 * Check whether any quota window has been used (> 0%).
 * An expiring reset is not spent if nothing has been used yet.
 * @param usage Current usage observation.
 * @returns True when at least one window has non-zero usage.
 */
export function anyWindowUsed(usage: AccountUsage | undefined): boolean {
  if (usage === undefined) return false
  return (usage.primary?.usedPercent ?? 0) > 0 || (usage.secondary?.usedPercent ?? 0) > 0
}

/**
 * Report whether an automatic weekly reset should wait for natural renewal instead of spending a credit.
 * Matches Magpie's `waitsForWeek`: skip when the week renews within `waitMs` AND the credit survives past renewal.
 * @param weekResetAt Epoch milliseconds when the exhausted week renews.
 * @param creditExpiresAt Epoch milliseconds when the chosen credit expires, or null if never.
 * @param now Current clock in milliseconds.
 * @param waitMs Configured wait window (0 disables waiting).
 * @returns True when spending should be deferred to natural renewal.
 */
export function waitsForWeekRenewal(weekResetAt: number, creditExpiresAt: number | null, now: number, waitMs: number): boolean {
  if (waitMs <= 0 || weekResetAt - now > waitMs) return false
  return creditExpiresAt === null || creditExpiresAt > weekResetAt
}

/**
 * Report whether an expiring reset credit should be spent automatically right now.
 * Matches Magpie's `expiringResetSpent`: spend within `leadMs` before expiry, or immediately
 * if the account is currently exhausted past the credit's expiry (nothing more can be used by waiting).
 * @param creditExpiresAt Epoch milliseconds when the soonest credit expires, or null if never.
 * @param usage Current usage observation.
 * @param now Current clock in milliseconds.
 * @param leadMs Configured lead time before expiry.
 * @returns True when the credit is due to be spent now.
 */
export function expiringResetDue(
  creditExpiresAt: number | null,
  usage: AccountUsage | undefined,
  now: number,
  leadMs: number,
): boolean {
  if (creditExpiresAt === null || creditExpiresAt <= now || !anyWindowUsed(usage)) return false
  if (creditExpiresAt - now <= leadMs) return true
  // If every exhausted window recovers AFTER the credit expires, waiting cannot use any more allowance.
  const exhaustedResets = [usage?.primary, usage?.secondary]
    .filter((w): w is NonNullable<typeof w> => w !== undefined && w.usedPercent >= 100 && w.resetAt !== undefined && w.resetAt > now)
    .map(w => w.resetAt!)
  return exhaustedResets.length > 0 && Math.max(...exhaustedResets) >= creditExpiresAt
}

/**
 * Append a new reset usage record and prune entries older than 90 days or above the cap.
 * @param existing Existing durable records.
 * @param entry Newly consumed reset record.
 * @param now Current clock in milliseconds.
 * @returns Bounded durable history in chronological order.
 */
export function appendResetHistory(
  existing: readonly ResetUseRecord[] | undefined,
  entry: ResetUseRecord,
  now: number,
): ResetUseRecord[] {
  const kept = (existing ?? []).filter(item => now - item.at <= RESET_HISTORY_RETENTION_MS)
  kept.push(entry)
  return kept.length > RESET_HISTORY_MAX_ENTRIES ? kept.slice(-RESET_HISTORY_MAX_ENTRIES) : kept
}

/**
 * Consume one specific Codex rate-limit reset credit using an idempotent `redeem_request_id`.
 * @param fetchFn Transport fetch implementation.
 * @param endpoint Full URL to `/wham/rate-limit-reset-credits/consume`.
 * @param headers Authenticated account headers (Bearer token + ChatGPT-Account-Id).
 * @param creditId Exact available credit identifier selected from a fresh read.
 * @param redeemRequestId UUIDv4 idempotency key for this consume attempt.
 * @param signal Cancellation / timeout signal.
 * @returns Upstream reset outcome (`reset`, `nothing_to_reset`, `no_credit`, `already_redeemed`).
 */
export async function consumeResetCredit(
  fetchFn: typeof globalThis.fetch,
  endpoint: string,
  headers: Record<string, string>,
  creditId: string,
  redeemRequestId: string,
  signal: AbortSignal,
): Promise<ResetOutcome> {
  const response = await fetchFn(endpoint, {
    method: 'POST',
    redirect: 'error',
    signal,
    headers: {
      ...headers,
      Accept: 'application/json',
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ credit_id: creditId, redeem_request_id: redeemRequestId }),
  })
  if (!response.ok) {
    await response.body?.cancel()
    throw new AccountError(`重置请求返回 HTTP ${response.status}。`, 'RESET_HTTP_FAILED', response.status)
  }
  const raw = await readBoundedJson(response, 262_144, signal)
  const parsed = consumeWireSchema.safeParse(raw)
  if (!parsed.success) {
    throw new AccountError('重置接口返回格式无效。', 'RESET_INVALID_RESPONSE')
  }
  return { code: parsed.data.code, windows: parsed.data.windows_reset ?? 0 }
}
