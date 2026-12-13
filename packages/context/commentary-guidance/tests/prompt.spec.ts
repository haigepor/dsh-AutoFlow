/** The shipped paragraph reaches every Agent, and the switch withdraws it. */

import { Context } from '@deepseek-ai/cordis'
import SessionStore from '@deepseek-ai/dsh-session-store'
import { MemorySessionDataService } from '@deepseek-ai/dsh-agent-loop-testkit'
import SessionProjectionRegistry from '@deepseek-ai/dsh-session-projection'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import { afterEach, describe, expect, it } from 'vitest'
import { apply, Config, inject } from '../src/index.ts'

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
  config: { enabled?: boolean; detail?: 'standard' | 'detailed' | 'concise'; quietSteps?: number } = {},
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
    expect(guidance).toContain('# Final answer')
    expect(guidance).toContain('Let a batch of related operations finish before reporting')
    expect(guidance).toContain('Never delay the final answer')
    expect(guidance).toContain('# Work plan')
    expect(guidance).toContain('use todo_write when available')
    expect(guidance).toContain('Use **bold** sparingly')
    expect(guidance).toContain('is unverified, never a failed test')
    expect(guidance).toContain('- **Separate verified from unverified**')
    expect(guidance).toContain('- **Match claims to evidence**')
    expect(guidance).not.toContain('- **Offer next steps**')
  })

  it.each([
    ['concise', '在发起第一次工具调用之前先输出一句简短可见的文字回应'],
    ['standard', '先用一两句话开场'],
    ['detailed', '先用一小段话交代这轮的做法'],
  ] as const)('renders the %s closing tier', async (detail, marker) => {
    ctx = await mount({ detail })

    const guidance = await guidanceText(ctx)
    expect(guidance).toContain(marker)
    expect(guidance).toContain('Time alone never warrants a message')
    expect(guidance).toContain('Only a real user request starts an opening note')
    expect(guidance).toContain('Interrupt immediately for a blocker')
    expect(guidance).toContain('At a progress checkpoint')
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

  it('registers nothing while the switch is off', async () => {
    ctx = await mount({ enabled: false })
    expect(await guidanceText(ctx)).toBe('')
  })
})
