import { describe, expect, test } from 'vitest'
import {
  escalationHintMarker,
  sandboxDenialMarker,
  sandboxPermissionsDescription,
} from '../src/escalation.ts'

describe('sandbox escalation guidance', () => {
  test.each(['read-only', 'workspace-write', 'danger-full-access'] as const)('reports a denial under %s mode', (mode) => {
    expect(sandboxDenialMarker(mode)).toBe(`[sandbox: file access denied under ${mode} mode]`)
  })

  test.each(['command', 'operation'])('limits the %s retry to the same action and current approval policy', (subject) => {
    expect(escalationHintMarker(subject)).toBe(
      `[sandbox: escalation available — retry this exact ${subject} once with sandbox_permissions (the narrowest wider mode that suffices) + justification; authorization depends on the current approval policy]`,
    )
    expect(sandboxPermissionsDescription(subject)).toBe(
      `The narrowest wider sandbox mode for a one-shot retry of the exact ${subject} the sandbox just denied. Pair with justification; authorization depends on the current approval policy.`,
    )
  })
})
