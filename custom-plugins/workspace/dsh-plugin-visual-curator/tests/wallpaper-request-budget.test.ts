/** Actual request cancellation, unrestricted reasoning and timer disposal. */
import assert from 'node:assert/strict'
import test from 'node:test'
import { wallpaperRequestBudget } from '../src/host/wallpaper-request-budget.ts'
import { wallpaperReviewBudgetSchema, resolveWallpaperProcessing } from '../src/shared/wallpaper-policy.ts'

function aborted(signal: AbortSignal) {
  return signal.aborted ? Promise.resolve() : new Promise<void>(resolve => signal.addEventListener('abort', () => resolve(), { once: true }))
}

test('review wall-clock cancellation stops an in-flight request with structured failure', { timeout: 3000 }, async () => {
  const budget = wallpaperRequestBudget(wallpaperReviewBudgetSchema.parse({ version: 'bounded-review-v1', maxMs: 30 }), new AbortController().signal)
  try { await aborted(budget.signal); assert.equal(budget.failure?.stage, 'review-wall-clock'); assert.equal(budget.failure?.retryable, false) }
  finally { budget.close() }
})

test('silence is measured after the first actual output rather than during initial model preparation', { timeout: 3000 }, async () => {
  const budget = wallpaperRequestBudget(wallpaperReviewBudgetSchema.parse({ version: 'bounded-review-v1', maxMs: 2000, maxSilenceMs: 30 }), new AbortController().signal)
  try { budget.observe({ content: 'Started' }); await aborted(budget.signal); assert.equal(budget.failure?.stage, 'review-stream-idle') }
  finally { budget.close() }
})

test('native reasoning has no character cutoff even when reading an old saved allowance', () => {
  const budget = wallpaperRequestBudget(wallpaperReviewBudgetSchema.parse({ version: 'bounded-review-v1', maxReasoningChars: 8 }), new AbortController().signal)
  try {
    budget.observe({ reasoning: 'x'.repeat(100000) })
    assert.equal(budget.signal.aborted, false)
    assert.equal(budget.failure, undefined)
    const policy = resolveWallpaperProcessing({ reviewBudget: { version: 'bounded-review-v1', maxReasoningChars: 8 } }).reviewBudget
    assert.ok(policy); assert.equal(Object.hasOwn(policy, 'maxReasoningChars'), false)
    assert.equal(policy.maxTokens, undefined); assert.equal(policy.reasoningEffort, undefined)
  } finally { budget.close() }
})

test('parent cancellation retains its reason and closing a successful request clears local timers', { timeout: 3000 }, async () => {
  const parent = new AbortController(), budget = wallpaperRequestBudget(wallpaperReviewBudgetSchema.parse({ version: 'bounded-review-v1', maxMs: 20 }), parent.signal)
  const reason = new Error('Paused by owning run')
  parent.abort(reason); await aborted(budget.signal); budget.close()
  assert.equal(budget.signal.reason, reason); assert.equal(budget.failure, undefined)
  const complete = wallpaperRequestBudget(wallpaperReviewBudgetSchema.parse({ version: 'bounded-review-v1', maxMs: 20 }), new AbortController().signal)
  complete.close()
  await new Promise(resolve => setTimeout(resolve, 40))
  assert.equal(complete.signal.aborted, false)
})

test('a new physical request starts a fresh prefill period while retaining the total task deadline', { timeout: 3000 }, async () => {
  const budget = wallpaperRequestBudget(wallpaperReviewBudgetSchema.parse({ version: 'bounded-review-v1', maxMs: 2000, maxSilenceMs: 20 }), new AbortController().signal)
  try {
    budget.observe({ reasoning: 'Claim request' }); budget.requestStarted()
    await new Promise(resolve => setTimeout(resolve, 50)); assert.equal(budget.signal.aborted, false)
    budget.observe({ reasoning: 'Actual vision response' }); await aborted(budget.signal)
    assert.equal(budget.failure?.stage, 'review-stream-idle')
  } finally { budget.close() }
})

test('deferred wall-clock excludes queueing and claim overhead until the actual review request starts', { timeout: 3000 }, async () => {
  const budget = wallpaperRequestBudget(wallpaperReviewBudgetSchema.parse({ version: 'bounded-review-v1', maxMs: 40 }), new AbortController().signal, { deferWallClock: true })
  try {
    await new Promise(resolve => setTimeout(resolve, 65))
    assert.equal(budget.signal.aborted, false, 'Wall-clock must not expire before the review model request starts')
    budget.requestStarted()
    await aborted(budget.signal)
    assert.equal(budget.failure?.stage, 'review-wall-clock')
  } finally { budget.close() }
})

test('direct-crop defaults configure bounded review budgets while keeping category-aware soft guides unless fixed-safe is requested', () => {
  const ordinary = resolveWallpaperProcessing()
  assert.equal(ordinary.subjectSafety, undefined); assert.equal(ordinary.reviewBudget, undefined)
  const direct = resolveWallpaperProcessing(undefined, 'native', 'direct-crop-v1')
  assert.equal(direct.subjectSafety, undefined); assert.ok(direct.reviewBudget)
  assert.equal(direct.reviewBudget.maxMs, 600000); assert.equal(direct.reviewBudget.maxSilenceMs, 120000); assert.equal(direct.reviewBudget.maxTokens, undefined); assert.equal(direct.reviewBudget.reasoningEffort, 'low')
  const fixed = resolveWallpaperProcessing({ subjectSafety: { version: 'fixed-safe-v1' } }, 'native', 'direct-crop-v1')
  assert.equal(fixed.subjectSafety?.version, 'fixed-safe-v1')
})
