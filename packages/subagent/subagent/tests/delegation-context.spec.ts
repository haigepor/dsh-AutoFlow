import { describe, expect, test } from 'vitest'
import { subagentDelegationContext } from '../src/child-agent.ts'

describe('subagentDelegationContext', () => {
  test('uses the session policies and hands denied operations back to the delegator', () => {
    const text = subagentDelegationContext()
    expect(text).toContain('Use the current sandbox and approval policies for this session.')
    expect(text).toContain('report the limitation to the delegating agent')
    expect(text).not.toContain('auto-granted')
    expect(text).not.toContain('cannot be widened')
  })

  test('identifies agent messages and keeps replies addressed to the human', () => {
    const text = subagentDelegationContext()
    expect(text).toContain('Agent <name> sent a message:')
    expect(text).toContain('answer the human user in your reply')
  })
})
