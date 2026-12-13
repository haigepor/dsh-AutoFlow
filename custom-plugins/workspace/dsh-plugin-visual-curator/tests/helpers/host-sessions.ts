import assert from 'node:assert/strict'
import { SessionStore } from '@deepseek-ai/dsh-session-store'

export function hostSessions(value: unknown): SessionStore {
  assert.ok(value instanceof SessionStore)
  return value
}
