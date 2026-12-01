/** Actionable non-Curator failures surface sanitized diagnostics instead of opaque fallback text. */
import assert from 'node:assert/strict'
import test from 'node:test'
import { z } from 'zod'
import { LlmError } from '@deepseek-ai/dsh-llm'
import { safeFailure } from '../src/host/runtime.ts'
import { CuratorError } from '../src/shared/errors.ts'

test('safeFailure surfaces workspace, image-service, model, validation and system errors cleanly', () => {
  const missingDir = safeFailure(new Error('working-directory: directory does not exist: "C:\\Users\\demo\\missing"'))
  assert.equal(missingDir.code, 'configuration-required')
  assert.equal(missingDir.stage, 'workspace')
  assert.match(missingDir.safeMessage, /working-directory: directory does not exist/)

  const imageFull = Object.assign(new Error('Image task history is full. Remove completed tasks from settings before starting a new task.'), { name: 'ImageServiceError', code: 'image-history-full' })
  const imageFailure = safeFailure(imageFull)
  assert.equal(imageFailure.code, 'image-history-full')
  assert.equal(imageFailure.stage, 'wallpaper-edit')
  assert.equal(imageFailure.retryable, false)
  assert.match(imageFailure.safeMessage, /Image task history is full/)

  const imageQueue = Object.assign(new Error('The image task queue is full.'), { name: 'ImageServiceError', code: 'image-queue-full' })
  assert.equal(safeFailure(imageQueue).retryable, true)

  const rateLimited = safeFailure(new LlmError('Too many requests with Bearer secret-token-123456', 'RATE_LIMIT', { status: 429 }))
  assert.equal(rateLimited.code, 'RATE_LIMIT')
  assert.equal(rateLimited.stage, 'model')
  assert.equal(rateLimited.retryable, true)
  assert.match(rateLimited.safeMessage, /HTTP 429/)
  assert.doesNotMatch(rateLimited.safeMessage, /secret-token-123456/)
  assert.match(rateLimited.safeMessage, /Bearer \[redacted\]/)

  const parsed = z.object({ reason: z.string().max(4) }).safeParse({ reason: 'too-long' })
  assert.equal(parsed.success, false)
  const zodFailure = safeFailure(parsed.error)
  assert.equal(zodFailure.code, 'invalid-input')
  assert.equal(zodFailure.stage, 'validation')
  assert.match(zodFailure.safeMessage, /reason:/)

  const enoent = Object.assign(new Error('ENOENT: no such file or directory'), { code: 'ENOENT' })
  const osFailure = safeFailure(enoent)
  assert.equal(osFailure.code, 'ENOENT')
  assert.equal(osFailure.stage, 'system')
})

test('safeFailure preserves CuratorError and redacts secrets or raw upstream documents', () => {
  const curator = safeFailure(new CuratorError('budget-exhausted', 'budget', 'The saved task budget is exhausted.'))
  assert.equal(curator.code, 'budget-exhausted')
  assert.equal(curator.safeMessage, 'The saved task budget is exhausted.')

  const leaky = safeFailure(new Error('upstream failed api_key=abc123456789 sk-live-secret987654321 password=my-pass'))
  assert.doesNotMatch(leaky.safeMessage, /abc123456789|sk-live-secret987654321|my-pass/)
  assert.match(leaky.safeMessage, /\[redacted\]/)

  const html = safeFailure(new Error('<html><body>502 Bad Gateway</body></html>'))
  assert.equal(html.code, 'capability-unavailable')
  assert.equal(html.safeMessage, 'The operation failed. Saved results remain available.')

  const unknownValue = safeFailure('non-error-value')
  assert.equal(unknownValue.code, 'capability-unavailable')
  assert.equal(unknownValue.safeMessage, 'The operation failed. Saved results remain available.')
})
