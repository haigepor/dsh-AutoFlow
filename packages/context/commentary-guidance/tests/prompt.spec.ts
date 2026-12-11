/** The shipped paragraph reaches every Agent, and the switch withdraws it. */

import { Context } from '@deepseek-ai/cordis'
import SessionProjectionRegistry from '@deepseek-ai/dsh-session-projection'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import { afterEach, describe, expect, it } from 'vitest'
import { apply, Config, inject } from '../src/index.ts'

let ctx: Context | undefined

afterEach(async () => {
  await ctx?.fiber.dispose()
  ctx = undefined
})

/** Mount the prompt registry plus this plugin under one settled context. */
async function mount(enabled?: boolean): Promise<Context> {
  const root = new Context()
  await root.plugin(SessionProjectionRegistry)
  await root.plugin(SystemPrompt, { personaPrefix: '' })
  await root.plugin({ apply, inject, Config }, enabled === undefined ? {} : { enabled }).await()
  return root
}

describe('commentary guidance', () => {
  it('registers the shipped paragraph as required runtime context', async () => {
    ctx = await mount()
    const contexts = (await ctx.systemPrompt.assemble()).contexts
    const guidance = contexts.find(entry => entry.name === 'commentary-guidance')

    expect(guidance?.text).toContain('收到用户的新消息、提问或追问时，在发起第一次工具调用之前先输出一句简短可见的文字回应')
    expect(guidance?.text).toContain('# Responsiveness')
    expect(guidance?.text).toContain('- **Do not narrate every command**')
    expect(guidance?.text).toContain('# Sharing progress updates')
    expect(guidance?.text).toContain('# Final answer')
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
    ctx = await mount(false)
    const contexts = (await ctx.systemPrompt.assemble()).contexts
    expect(contexts.find(entry => entry.name === 'commentary-guidance')?.text ?? '').toBe('')
  })
})
