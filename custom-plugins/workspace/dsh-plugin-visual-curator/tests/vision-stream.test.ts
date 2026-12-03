import { test } from 'node:test'
import assert from 'node:assert/strict'
import { VisionStream } from '../src/media/vision-stream.ts'

test('stream transport failures retain exact diagnostics and retry only recoverable errors', () => {
  const incomplete = new VisionStream()
  assert.throws(() => incomplete.finish(Buffer.from('data: {"choices":[]}\n\n')), error => error instanceof Error && 'retryable' in error && error.retryable === true && 'diagnostics' in error && JSON.stringify(error.diagnostics).includes('incomplete-stream'))
  const invalidFields = new VisionStream()
  assert.throws(() => invalidFields.push(Buffer.from('data: {"unexpected":"frame"}\n\n')), error => error instanceof Error && 'diagnostics' in error && JSON.stringify(error.diagnostics).includes('invalid-event-fields'))
  for (const [code, retryable] of [['server_error', true], ['invalid_api_key', false]] as const) {
    const failed = new VisionStream()
    assert.throws(() => failed.push(Buffer.from(`data: ${JSON.stringify({ error: { code } })}\n\n`)), error => error instanceof Error && 'code' in error && error.code === 'remote-request-failed' && 'retryable' in error && error.retryable === retryable)
  }
})
