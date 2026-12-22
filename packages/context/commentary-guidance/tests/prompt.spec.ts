/** The shipped paragraph reaches every Agent, and the switch withdraws it. */

import { Context } from '@deepseek-ai/cordis'
import SessionStore from '@deepseek-ai/dsh-session-store'
import { MemorySessionDataService } from '@deepseek-ai/dsh-agent-loop-testkit'
import SessionProjectionRegistry from '@deepseek-ai/dsh-session-projection'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import { createAssistantMessage, createToolResultMessage, createUserMessage, type ToolCallId } from '@deepseek-ai/dsh-llm'
import type { SessionId } from '@deepseek-ai/dsh-session'
import type { PreStepDecision } from '@deepseek-ai/dsh-agent'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { apply, composeGuidance, Config, inject } from '../src/index.ts'

let ctx: Context | undefined

afterEach(async () => {
  await ctx?.fiber.dispose()
  ctx = undefined
})

/**
 * Mount the prompt registry plus this plugin under one settled context.
 * @param config - row fields a test overrides; the schema fills the rest.
 */
async function mount(
  config: {
    enabled?: boolean
    periodicCheckpoints?: boolean
    titleLanguage?: ReturnType<Config['titleLanguage']['get']>
    detail?: 'standard' | 'detailed' | 'concise'
    quietSteps?: number
    longWaitSeconds?: number
  } = {},
): Promise<Context> {
  const root = new Context()
  await root.plugin(SessionStore)
  await root.plugin(MemorySessionDataService)
  await root.plugin(SessionProjectionRegistry)
  await root.plugin(SystemPrompt, { personaPrefix: '' })
  await root.plugin({ apply, inject, Config }, config).await()
  return root
}

/**
 * Read the one guidance context this plugin registers.
 * @param context - settled root carrying the prompt registry.
 * @returns the context text, or an empty string when the switch withdrew it.
 */
async function guidanceText(context: Context): Promise<string> {
  const contexts = (await context.systemPrompt.assemble()).contexts
  return contexts.find(entry => entry.name === 'commentary-guidance')?.text ?? ''
}

describe('commentary guidance', () => {
  it('registers the shipped paragraph as required runtime context', async () => {
    ctx = await mount()
    const guidance = await guidanceText(ctx)

    expect(guidance).toContain('收到用户的新消息、提问或追问时')
    expect(guidance).toContain('# Responsiveness')
    expect(guidance).toContain('- **Do not narrate every command**')
    expect(guidance).toContain('# Sharing progress updates')
    const final = (await ctx.systemPrompt.assemble()).contexts.find(entry => entry.name === 'final-answer-guidance')?.text
    expect(guidance).not.toContain('# Final answer')
    expect(final).toContain('# Final answer')
    expect(composeGuidance('standard')).toBe(`${guidance}\n\n${final}`)
    expect(guidance).toContain('Let a batch of related operations finish silently inside the same sub-task')
    const titles = (await ctx.systemPrompt.assemble()).contexts.find(entry => entry.name === 'step-title-language')?.text
    expect(titles).toContain('collapsed secondary headings without emitting chat prose')
    expect(titles).toContain('Write short verb-noun titles in English')
    expect(titles).toContain('`todo_write` items, tool `description` fields')
    expect(titles).toContain('only to step titles')
    expect(final).toContain('never combine **bold** with inline code')
    expect(guidance).toContain('Compare the results together once they change the decision')
    expect(guidance).toContain('Never delay the final answer')
    expect(guidance).toContain('# Work plan')
    expect(guidance).toContain('use todo_write when available')
    expect(final).toContain('Use **bold** sparingly')
    expect(final).toContain('is unverified, never a failed test')
    expect(final).toContain('- **Separate verified from unverified**')
    expect(final).toContain('- **Match claims to evidence**')
    expect(final).not.toContain('- **Offer next steps**')
  })

  it.each([
    ['concise', '在发起第一次工具调用之前先输出一句简短可见的文字回应'],
    ['standard', '先用一两句话开场'],
    ['detailed', '先用一小段话交代这轮的做法'],
  ] as const)('renders the %s closing tier', async (detail, marker) => {
    ctx = await mount({ detail })

    const guidance = await guidanceText(ctx)
    expect(guidance).toContain(marker)
    expect(guidance).toContain('Between explicit checkpoints, skip time-based updates')
    expect(guidance).toContain('Only a real user request starts an opening note')
    expect(guidance).toContain('Interrupt immediately for a blocker')
    expect(guidance).toContain('At a major phase boundary or progress checkpoint')
    expect(guidance).not.toMatch(/roughly a minute|per completed subgoal|每完成一个子目标/)
  })

  it('defaults to the standard closing tier', async () => {
    ctx = await mount()
    const guidance = await guidanceText(ctx)

    expect(guidance).toContain('先用一两句话开场')
    expect(guidance).not.toContain('先用一小段话交代这轮的做法')
  })

  it('survives a complete-prompt persona that replaces every section', async () => {
    ctx = await mount()
    const dispose = ctx.systemPrompt.section({ name: 'exclusive', order: 0, complete: true, text: 'Exclusive persona.' })

    const assembled = await ctx.systemPrompt.assemble()
    expect(assembled.sections.map(entry => entry.name)).toEqual(['exclusive'])
    expect(assembled.contexts.some(entry => entry.name === 'commentary-guidance')).toBe(true)

    dispose()
  })

  it.each([
    ['zh', 'Simplified Chinese'], ['ja', 'Japanese'], ['fr', 'French'], ['es', 'Spanish'],
    ['de', 'German'], ['ru', 'Russian'], ['pt', 'Portuguese'],
  ] as const)('keeps %s step titles when opening notes are disabled', async (titleLanguage, language) => {
    ctx = await mount({ enabled: false, titleLanguage })
    const titles = (await ctx.systemPrompt.assemble()).contexts.find(entry => entry.name === 'step-title-language')?.text
    expect(titles).toContain(`titles in ${language}`)
    expect(await guidanceText(ctx)).toBe('')
    const final = (await ctx.systemPrompt.assemble()).contexts.find(entry => entry.name === 'final-answer-guidance')
    expect(final?.text).toContain('one compact Markdown table')
    expect(final?.text).toContain('no collapsible panels')
  })

  it('escalates an ignored optional check and retries once during slow work', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(1_000)
    try {
      ctx = await mount()
      const data = await ctx.sessionData.create('session-default-off' as SessionId, { cwd: '/tmp' })
      const session = ctx.sessions.prepare(data, { mode: 'create' })
      ctx.sessions.enter(session)
      ctx.sessions.announce(session)
      const agent = { session } as never
      const runPreStep = async (turn: number, step: number): Promise<PreStepDecision> => ctx!.waterfall(
        'agent/pre-step',
        { agent, turn, step, signal: new AbortController().signal } as never,
        async (): Promise<PreStepDecision> => ({ kind: 'enter', messages: [] }),
      )

      session.append('step/start', { turn: 1, step: 1 })
      vi.advanceTimersByTime(600_000)
      session.append('tool/result', {
        turn: 1,
        step: 1,
        message: createToolResultMessage({ callId: 'c1' as ToolCallId, content: [{ type: 'text', text: 'slow' }], isError: false }),
      }, { surfaceOp: 'append' })
      const soft = await runPreStep(1, 2)
      expect(soft.kind === 'enter' && soft.messages[0]?.source).toMatchObject({
        kind: 'commentary-guidance', sections: [{ name: 'progress-soft-check' }],
      })
      session.append('step/start', { turn: 1, step: 2 })
      if (soft.kind === 'enter') session.append('user/message', soft.messages[0]!, { surfaceOp: 'append' })
      vi.advanceTimersByTime(120_000)
      session.append('tool/result', {
        turn: 1, step: 2,
        message: createToolResultMessage({ callId: 'c2' as ToolCallId, content: [{ type: 'text', text: 'slow' }], isError: false }),
      }, { surfaceOp: 'append' })
      const hard = await runPreStep(1, 3)
      expect(hard.kind === 'enter' && hard.messages[0]?.source).toMatchObject({ sections: [{ name: 'progress-checkpoint' }] })
      session.append('step/start', { turn: 1, step: 3 })
      if (hard.kind === 'enter') session.append('user/message', hard.messages[0]!, { surfaceOp: 'append' })
      expect(await runPreStep(1, 4)).toEqual({ kind: 'enter', messages: [] })
      const retry = await runPreStep(1, 5)
      expect(retry.kind === 'enter' && retry.messages[0]?.source).toMatchObject({ sections: [{ name: 'progress-retry' }] })
    } finally {
      vi.useRealTimers()
    }
  })

  it('caps quiet-window reminders per phase and emits opt-in checkpoint and retry reminders via agent/pre-step', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(1_000)
    try {
      ctx = await mount({ quietSteps: 4, periodicCheckpoints: true, longWaitSeconds: 180 })
      const data = await ctx.sessionData.create('session-test' as SessionId, { cwd: '/tmp' })
      const session = ctx.sessions.prepare(data, { mode: 'create' })
      ctx.sessions.enter(session)
      ctx.sessions.announce(session)
      const agent = { session } as never
      const runPreStep = async (
        turn: number,
        step: number,
        base: PreStepDecision = { kind: 'enter', messages: [] },
        signal = new AbortController().signal,
      ): Promise<PreStepDecision> => ctx!.waterfall(
        'agent/pre-step',
        { agent, turn, step, signal } as never,
        async () => base,
      )

      // Skip when rejected, aborted, carrying user input, or before any narration.
      expect(await runPreStep(1, 1, { kind: 'reject', reason: 'stop' } as never)).toMatchObject({ kind: 'reject' })
      const aborted = new AbortController()
      aborted.abort()
      expect(await runPreStep(1, 1, { kind: 'enter', messages: [] }, aborted.signal)).toEqual({ kind: 'enter', messages: [] })
      const withUser: PreStepDecision = {
        kind: 'enter',
        messages: [createUserMessage({ content: [{ type: 'text', text: 'hi' }], source: { kind: 'user' } })],
      }
      expect(await runPreStep(1, 1, withUser)).toEqual(withUser)
      const resume = { ...withUser, messages: [createUserMessage({
        content: [], source: { kind: 'retry', rpcId: 'continue' as never },
      })] }
      expect(await runPreStep(1, 1, resume)).toMatchObject({
        messages: [...resume.messages, { source: { sections: [{ name: 'progress-resume' }] } }],
      })
      expect(await runPreStep(1, 2, resume)).toEqual(resume)
      expect(await runPreStep(1, 1)).toEqual({ kind: 'enter', messages: [] })

      // Step 1 narrates -> Step 2 gets first quiet reminder.
      session.append('assistant/message', {
        turn: 1,
        step: 1,
        stream: [],
        message: createAssistantMessage({
          content: [
            { type: 'text', text: 'Opening.' },
            { type: 'tool-call', id: 'c1' as ToolCallId, name: 'read', arguments: '{}' },
          ],
          source: { kind: 'model', provider: 'p', model: 'm' } as never,
        }),
      }, { surfaceOp: 'append' })
      session.append('tool/result', {
        turn: 1,
        step: 1,
        message: createToolResultMessage({ callId: 'c1' as ToolCallId, content: [{ type: 'text', text: 'ok' }], isError: false }),
      }, { surfaceOp: 'append' })
      const quiet1 = await runPreStep(1, 2)
      expect(quiet1.kind === 'enter' && quiet1.messages[0]?.source).toMatchObject({
        kind: 'commentary-guidance',
        sections: [{ name: 'quiet-window' }],
      })
      if (quiet1.kind === 'enter') session.append('user/message', quiet1.messages[0]!, { surfaceOp: 'append' })

      // Step 2 ignores silence -> Step 3 gets second (and final) quiet reminder in this window.
      vi.advanceTimersByTime(1_000)
      session.append('assistant/message', {
        turn: 1,
        step: 2,
        stream: [],
        message: createAssistantMessage({
          content: [
            { type: 'text', text: 'Chatter.' },
            { type: 'tool-call', id: 'c2' as ToolCallId, name: 'read', arguments: '{}' },
          ],
          source: { kind: 'model', provider: 'p', model: 'm' } as never,
        }),
      }, { surfaceOp: 'append' })
      session.append('tool/result', {
        turn: 1,
        step: 2,
        message: createToolResultMessage({ callId: 'c2' as ToolCallId, content: [{ type: 'text', text: 'ok' }], isError: false }),
      }, { surfaceOp: 'append' })
      const quiet2 = await runPreStep(1, 3)
      expect(quiet2.kind === 'enter' && quiet2.messages[0]?.source).toMatchObject({
        kind: 'commentary-guidance',
        sections: [{ name: 'quiet-window' }],
      })
      if (quiet2.kind === 'enter') session.append('user/message', quiet2.messages[0]!, { surfaceOp: 'append' })

      // Step 3 ignores silence again -> quiet reminder budget (2) is exhausted, no spam.
      vi.advanceTimersByTime(1_000)
      session.append('assistant/message', {
        turn: 1,
        step: 3,
        stream: [],
        message: createAssistantMessage({
          content: [
            { type: 'text', text: 'More chatter.' },
            { type: 'tool-call', id: 'c3' as ToolCallId, name: 'read', arguments: '{}' },
          ],
          source: { kind: 'model', provider: 'p', model: 'm' } as never,
        }),
      }, { surfaceOp: 'append' })
      expect(await runPreStep(1, 4)).toEqual({ kind: 'enter', messages: [] })

      // After long wait, progress-checkpoint fires; after two silent steps, progress-retry fires.
      session.append('step/start', { turn: 1, step: 4 })
      vi.advanceTimersByTime(200_000)
      session.append('tool/result', {
        turn: 1,
        step: 4,
        message: createToolResultMessage({ callId: 'c3' as ToolCallId, content: [{ type: 'text', text: 'slow' }], isError: false }),
      }, { surfaceOp: 'append' })
      const checkpoint = await runPreStep(1, 5)
      expect(checkpoint.kind === 'enter' && checkpoint.messages[0]?.source).toMatchObject({
        kind: 'commentary-guidance',
        sections: [{ name: 'progress-checkpoint' }],
      })
      if (checkpoint.kind === 'enter') session.append('user/message', checkpoint.messages[0]!, { surfaceOp: 'append' })
      const retry = await runPreStep(1, 6)
      expect(retry.kind === 'enter' && retry.messages[0]?.source).toMatchObject({
        kind: 'commentary-guidance',
        sections: [{ name: 'progress-retry' }],
      })
    } finally {
      vi.useRealTimers()
    }
  })
})
