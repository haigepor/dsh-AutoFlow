import { describe, expect, it } from 'vitest'
import { cleanOptimizedPrompt, resolvePromptRoute } from '../src/host/plugin.ts'

describe('dsh-plugin-prompt-optimizer helpers', () => {
  it('cleans fences and accidental labels from rewritten prompts', () => {
    expect(cleanOptimizedPrompt('```markdown\n重构登录接口并补充单测\n```')).toBe('重构登录接口并补充单测')
    expect(cleanOptimizedPrompt('优化后的提示词：请检查 SQL 索引并给出压测方案')).toBe('请检查 SQL 索引并给出压测方案')
    expect(cleanOptimizedPrompt('Optimized prompt: Add retry backoff to HTTP client')).toBe('Add retry backoff to HTTP client')
  })

  it('resolves model route in priority order: override -> session -> default', () => {
    expect(resolvePromptRoute(
      { provider: 'openai', model: 'gpt-4.1-mini' },
      { provider: 'deepseek', model: 'deepseek-chat' },
      { provider: 'deepseek', model: 'deepseek-reasoner' },
    )).toEqual({ provider: 'openai', model: 'gpt-4.1-mini' })

    expect(resolvePromptRoute(
      { provider: '', model: '' },
      { provider: 'deepseek', model: 'deepseek-chat' },
      { provider: 'deepseek', model: 'deepseek-reasoner' },
    )).toEqual({ provider: 'deepseek', model: 'deepseek-chat' })

    expect(resolvePromptRoute(
      { provider: '', model: '' },
      undefined,
      { provider: 'deepseek', model: 'deepseek-reasoner' },
    )).toEqual({ provider: 'deepseek', model: 'deepseek-reasoner' })

    expect(resolvePromptRoute({ provider: '', model: '' }, undefined, undefined)).toBeUndefined()
  })
})
