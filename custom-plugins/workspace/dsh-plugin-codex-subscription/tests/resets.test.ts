import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import type { CredentialRecord } from '@deepseek-ai/dsh-credentials'
import { CodexAccounts, ACCOUNTS_KEY } from '../src/host/accounts/index.ts'
import { parseAvailableResetCredits, weekUsedUpAt, waitsForWeekRenewal, expiringResetDue, consumeResetCredit } from '../src/host/accounts/resets.ts'

function jwt(accountId: string): string {
  const payload = { exp: Math.floor(Date.now() / 1000) + 3600, email: `${accountId}@fixture.invalid`, sub: `user-${accountId}`,
    'https://api.openai.com/auth': { chatgpt_account_id: accountId, chatgpt_plan_type: 'pro' } }
  return `a.${Buffer.from(JSON.stringify(payload)).toString('base64url')}.c`
}

function keyFor(accountId: string): string {
  return `acct-${createHash('sha256').update(JSON.stringify([accountId, `user-${accountId}`])).digest('hex').slice(0, 24)}`
}

async function createFixture(fetchFn: typeof globalThis.fetch, now: () => number, opts?: { autoResetLeadMs?: number; autoResetWaitMs?: number }) {
  let stored: CredentialRecord | undefined, failWrites = false
  const credentials = {
    readRecord: async (key: string) => key === ACCOUNTS_KEY ? stored : undefined,
    modifyRecord: async (key: string, fn: (current: CredentialRecord | undefined) => Promise<CredentialRecord | undefined>) => {
      if (key !== ACCOUNTS_KEY) return undefined
      if (failWrites) throw new Error('Fixture credential storage failure')
      const next = await fn(stored)
      if (next !== undefined) stored = next
      return stored
    },
  }
  const authorization = {
    registerFlow: () => () => {},
    begin: async () => ({ status: 'cancelled' as const }),
    cancel: () => {},
  }
  const storageFailures: unknown[] = []
  const accounts = new CodexAccounts({
    credentials, authorization, fetch: fetchFn, clientId: 'test', authorizeUrl: 'https://auth.openai.com/oauth/authorize',
    tokenUrl: 'https://auth.openai.com/oauth/token', callbackPorts: [1455], loginTimeoutMs: 5000, tokenTimeoutMs: 5000,
    sessionAffinityLimit: 16, modelCooldownLimit: 16, cooldownMs: 1000, baseUrl: 'https://chatgpt.com/backend-api',
    clientVersion: '0.169.1', discoveryTtlMs: 60000, now,
    reportResetStorageFailure: error => { storageFailures.push(error) },
    ...(opts?.autoResetLeadMs === undefined ? {} : { autoResetLeadMs: opts.autoResetLeadMs }),
    ...(opts?.autoResetWaitMs === undefined ? {} : { autoResetWaitMs: opts.autoResetWaitMs }),
  })
  accounts.mount()
  const seed = async (ids: string[]) => {
    const map: Record<string, unknown> = {}
    for (const id of ids) {
      const k = keyFor(id)
      map[k] = {
        accountKey: k, accountId: id, label: id, email: `${id}@fixture.invalid`, userId: `user-${id}`,
        enabled: true, allowCredits: false, autoResetWeek: false, autoResetExpiring: false,
        priority: 0, revision: 1, createdAt: now(), updatedAt: now(),
        credential: { type: 'oauth', access: jwt(id), refresh: `r-${id}`, expires: Date.now() + 3600_000, accountId: id },
      }
    }
    stored = { kind: 'grant', payload: { version: 1, revision: 1, accounts: map } }
  }
  return { accounts, seed, close: () => accounts.dispose(), storageFailures, failWrites: (value: boolean) => { failWrites = value } }
}

test('parseAvailableResetCredits sorts soonest-expiring first and never-expiring last', () => {
  const parsed = parseAvailableResetCredits({
    available_count: 3,
    credits: [
      { id: 'never', status: 'available', expires_at: null },
      { id: 'later', status: 'available', expires_at: '2026-12-20T00:00:00Z' },
      { id: 'used', status: 'redeemed', expires_at: '2026-12-11T00:00:00Z' },
      { id: 'soonest', status: 'available', expires_at: '2026-12-12T00:00:00Z' },
    ],
  })
  assert.deepEqual(parsed?.map(c => c.id), ['soonest', 'later', 'never'])
})

test('weekUsedUpAt ignores 5-hour window and detects exhausted weekly window', () => {
  const now = 1_700_000_000_000
  assert.equal(weekUsedUpAt({
    status: 'ready', freshness: 'fresh', fetchedAt: now,
    primary: { usedPercent: 100, resetAt: now + 3600_000, windowSeconds: 18000 },
    secondary: { usedPercent: 50, resetAt: now + 5 * 86400_000, windowSeconds: 604800 },
  }, now), undefined)
  assert.equal(weekUsedUpAt({
    status: 'ready', freshness: 'fresh', fetchedAt: now,
    secondary: { usedPercent: 100, resetAt: now + 5 * 86400_000, windowSeconds: 604800 },
  }, now), now + 5 * 86400_000)
})

test('waitsForWeekRenewal and expiringResetDue match Magpie rules', () => {
  const now = 1_700_000_000_000
  const hour = 3600_000
  // Week renews in 2h, waitMs = 4h, credit expires in 10h -> wait!
  assert.equal(waitsForWeekRenewal(now + 2 * hour, now + 10 * hour, now, 4 * hour), true)
  // Credit expires in 1h (before week renewal) -> do NOT wait!
  assert.equal(waitsForWeekRenewal(now + 2 * hour, now + 1 * hour, now, 4 * hour), false)
  // Expiring reset due within 30m lead only if window has usage
  const used = { status: 'ready' as const, freshness: 'fresh' as const, fetchedAt: now, primary: { usedPercent: 10 } }
  const unused = { status: 'ready' as const, freshness: 'fresh' as const, fetchedAt: now, primary: { usedPercent: 0 } }
  assert.equal(expiringResetDue(now + 20 * 60_000, used, now, 30 * 60_000), true)
  assert.equal(expiringResetDue(now + 20 * 60_000, unused, now, 30 * 60_000), false)
  assert.equal(expiringResetDue(now + 2 * hour, used, now, 30 * 60_000), false)
})

test('manual useReset picks soonest credit, sends idempotent redeem_request_id, records history and refreshes usage', async () => {
  const now = Date.parse('2026-12-10T10:00:00Z')
  let spent = false
  const consumedPayloads: Array<{ credit_id: string; redeem_request_id: string }> = []
  const f = await createFixture(async (input, init) => {
    const url = String(input)
    if (url.endsWith('/wham/rate-limit-reset-credits/consume')) {
      consumedPayloads.push(JSON.parse(String(init?.body)))
      spent = true
      return Response.json({ code: 'reset', windows_reset: 2 })
    }
    if (url.endsWith('/wham/rate-limit-reset-credits')) {
      return Response.json({
        available_count: spent ? 1 : 2,
        credits: spent
          ? [{ id: 'credit-later', status: 'available', expires_at: '2026-12-25T00:00:00Z' }]
          : [
              { id: 'credit-later', status: 'available', expires_at: '2026-12-25T00:00:00Z' },
              { id: 'credit-soon', status: 'available', expires_at: '2026-12-12T00:00:00Z' },
            ],
      })
    }
    if (url.endsWith('/wham/usage')) {
      return Response.json({
        rate_limit: { allowed: true, primary_window: { used_percent: spent ? 0 : 80, reset_after_seconds: 18000, limit_window_seconds: 18000 } },
        rate_limit_reset_credits: { available_count: spent ? 1 : 2 },
      })
    }
    return Response.json({})
  }, () => now)
  try {
    await f.seed(['a'])
    const result = await f.accounts.useReset(keyFor('a'), 1)
    assert.equal(result.outcome.code, 'reset')
    assert.equal(result.outcome.windows, 2)
    assert.equal(consumedPayloads.length, 1)
    assert.equal(consumedPayloads[0]!.credit_id, 'credit-soon')
    assert.match(consumedPayloads[0]!.redeem_request_id, /^[0-9a-f-]{36}$/)
    assert.equal(result.account.usage?.primary?.usedPercent, 0)
    assert.equal(result.account.usage?.resetCredits?.availableCount, 1)
    assert.deepEqual(result.account.resetsUsed, [{ at: now, why: 'hand', windows: 2 }])
  } finally { await f.close() }
})

test('weekly auto-reset triggers only when pool has no other account and at most once per week', async () => {
  const now = Date.parse('2026-12-10T10:00:00Z')
  let resetCalls = 0
  let weekUsed = 100
  const f = await createFixture(async (input) => {
    const url = String(input)
    if (url.endsWith('/wham/rate-limit-reset-credits/consume')) {
      resetCalls++
      weekUsed = 0
      return Response.json({ code: 'reset', windows_reset: 2 })
    }
    if (url.endsWith('/wham/rate-limit-reset-credits')) {
      return Response.json({ available_count: 2 - resetCalls, credits: [{ id: `credit-${resetCalls}`, status: 'available', expires_at: '2026-12-20T00:00:00Z' }] })
    }
    if (url.endsWith('/wham/usage')) {
      return Response.json({
        rate_limit: { allowed: weekUsed < 100, secondary_window: { used_percent: weekUsed, reset_after_seconds: 5 * 86400, limit_window_seconds: 604800 } },
        rate_limit_reset_credits: { available_count: 2 - resetCalls },
      })
    }
    return Response.json({})
  }, () => now)
  try {
    await f.seed(['a'])
    await f.accounts.update(keyFor('a'), { revision: 1, autoResetWeek: true })
    const leased = await f.accounts.withAccount({ kind: 'text' }, async lease => lease.accountId)
    assert.equal(leased, 'a')
    assert.equal(resetCalls, 1)
    // Second exhaustion within the same week must NOT spend a second reset!
    weekUsed = 100
    await f.accounts.refreshAccount(keyFor('a'))
    await assert.rejects(f.accounts.withAccount({ kind: 'text' }, async lease => lease.accountId), { code: 'NO_AVAILABLE_ACCOUNT' })
    assert.equal(resetCalls, 1)
  } finally { await f.close() }
})

test('spendExpiringResets spends an expiring credit when windows are used and skips unused accounts', async () => {
  const now = Date.parse('2026-12-10T10:00:00Z')
  let resetCalls = 0
  const f = await createFixture(async (input) => {
    const url = String(input)
    if (url.endsWith('/wham/rate-limit-reset-credits/consume')) {
      resetCalls++
      return Response.json({ code: 'reset', windows_reset: 1 })
    }
    if (url.endsWith('/wham/rate-limit-reset-credits')) {
      return Response.json({ available_count: 1, credits: [{ id: 'expiring-1', status: 'available', expires_at: new Date(now + 15 * 60_000).toISOString() }] })
    }
    if (url.endsWith('/wham/usage')) {
      return Response.json({
        rate_limit: { allowed: true, primary_window: { used_percent: 35, reset_after_seconds: 18000, limit_window_seconds: 18000 } },
        rate_limit_reset_credits: { available_count: 1 },
      })
    }
    return Response.json({})
  }, () => now, { autoResetLeadMs: 30 * 60_000 })
  try {
    await f.seed(['a'])
    await f.accounts.update(keyFor('a'), { revision: 1, autoResetExpiring: true })
    const outcomes = await f.accounts.spendExpiringResets()
    assert.equal(outcomes.length, 1)
    assert.equal(outcomes[0]!.outcome.code, 'reset')
    assert.equal(resetCalls, 1)
  } finally { await f.close() }
})

test('a rejected manual reset releases the account lock without unhandled rejections', async () => {
  const f = await createFixture(async () => Response.json({ credits: [] }), Date.now)
  try {
    await f.seed(['a'])
    await assert.rejects(f.accounts.useReset(keyFor('a'), 2), { code: 'REVISION_CONFLICT' })
    const result = await f.accounts.useReset(keyFor('a'), 1)
    assert.equal(result.outcome.code, 'no_credit')
  } finally { await f.close() }
})

test('unknown upstream reset outcomes are rejected instead of treated as success', async () => {
  await assert.rejects(consumeResetCredit(async () => Response.json({ code: 'unexpected_failure' }),
    'https://fixture.invalid/consume', {}, 'fixture-credit', 'fixture-request', new AbortController().signal), { code: 'RESET_INVALID_RESPONSE' })
})

test('automatic resets never consume credits from a stale quota after a failed refresh', async () => {
  const now = Date.now()
  let pollsFail = false, consumed = 0
  const f = await createFixture(async input => {
    const url = String(input)
    if (url.endsWith('/consume')) { consumed++; return Response.json({ code: 'reset', windows_reset: 2 }) }
    if (url.endsWith('/wham/usage')) return pollsFail ? new Response(null, { status: 500 }) : Response.json({
      rate_limit: { allowed: false, secondary_window: { used_percent: 100, reset_after_seconds: 604800, limit_window_seconds: 604800 } },
      rate_limit_reset_credits: { available_count: 1 },
    })
    if (url.endsWith('/rate-limit-reset-credits')) return Response.json({ credits: [
      { id: 'soon', status: 'available', expires_at: new Date(now + 60000).toISOString() },
    ] })
    return Response.json({ models: [] })
  }, () => now)
  try {
    await f.seed(['a'])
    await f.accounts.update(keyFor('a'), { revision: 1, autoResetWeek: true, autoResetExpiring: true })
    await f.accounts.list()
    pollsFail = true
    assert.equal(await f.accounts.autoUseWeeklyReset(keyFor('a')), undefined)
    assert.deepEqual(await f.accounts.spendExpiringResets(), [])
    assert.equal(consumed, 0)
    assert.equal((await f.accounts.getAccountStatus(keyFor('a'))).usage?.status, 'error')
  } finally { await f.close() }
})

test('a committed reset with failed history storage is reported and retried without consuming another credit', async () => {
  const now = Date.now()
  let consumed = 0
  const f = await createFixture(async input => {
    const url = String(input)
    if (url.endsWith('/consume')) {
      consumed++
      f.failWrites(true)
      return Response.json({ code: 'reset', windows_reset: 2 })
    }
    if (url.endsWith('/rate-limit-reset-credits')) return Response.json({ credits: [
      { id: `credit-${consumed}`, status: 'available', expires_at: null },
    ] })
    return Response.json({})
  }, () => now)
  try {
    await f.seed(['a'])
    await assert.rejects(f.accounts.useReset(keyFor('a'), 1), { code: 'RESET_STORAGE_FAILED' })
    assert.equal(consumed, 1)
    assert.equal(f.storageFailures.length, 1)
    await assert.rejects(f.accounts.useReset(keyFor('a'), 1), { code: 'RESET_STORAGE_FAILED' })
    assert.equal(consumed, 1)
    f.failWrites(false)
    const retried = await f.accounts.useReset(keyFor('a'), 1)
    assert.equal(retried.outcome.code, 'reset')
    assert.equal(consumed, 1)
    assert.deepEqual(retried.account.resetsUsed, [{ at: now, why: 'hand', windows: 2 }])
  } finally { f.failWrites(false); await f.close() }
})
