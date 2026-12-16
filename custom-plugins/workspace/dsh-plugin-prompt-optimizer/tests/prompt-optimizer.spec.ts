import { describe, expect, it } from 'vitest'
import {
  buildOptimizerUserMessage, buildSessionContext, cleanOptimizedPrompt, resolvePromptRoute,
} from '../src/host/plugin.ts'

describe('dsh-plugin-prompt-optimizer helpers', () => {
  it('cleans fences, XML wrappers, and accidental labels from rewritten prompts', () => {
    expect(cleanOptimizedPrompt('```markdown\n重构登录接口并补充单测\n```')).toBe('重构登录接口并补充单测')
    expect(cleanOptimizedPrompt('<optimized_prompt>\n修复超时重试\n</optimized_prompt>')).toBe('修复超时重试')
    expect(cleanOptimizedPrompt('优化后的提示词：请检查 SQL 索引并给出压测方案')).toBe('请检查 SQL 索引并给出压测方案')
    expect(cleanOptimizedPrompt('Optimized prompt: Add retry backoff to HTTP client')).toBe('Add retry backoff to HTTP client')
  })

  it('extracts compact session context while filtering synthetic reminders', () => {
    const ctx = buildSessionContext({
      header: { cwd: 'D:\\workspace\\sample' },
      deriveMessages: () => [
        { role: 'user', content: [{ type: 'text', text: '排查 example.dart 空响应' }], source: { kind: 'user' } },
        { role: 'user', content: [{ type: 'text', text: '<system-reminder>quiet</system-reminder>' }], source: { kind: 'commentary-guidance' } },
        { role: 'assistant', content: [{ type: 'text', text: '已定位到 _fetchPlayback 缺少通道回退。' }] },
      ],
    })
    expect(ctx).toContain('Workspace: D:\\workspace\\sample')
    expect(ctx).toContain('user: 排查 example.dart 空响应')
    expect(ctx).toContain('assistant: 已定位到 _fetchPlayback 缺少通道回退。')
    expect(ctx).not.toContain('quiet')

    const msg = buildOptimizerUserMessage('把这个重试逻辑也补一下', ctx)
    expect(msg).toContain('<conversation_context>')
    expect(msg).toContain('<user_draft>\n把这个重试逻辑也补一下\n</user_draft>')
    expect(buildOptimizerUserMessage('直接修', '')).toBe('<user_draft>\n直接修\n</user_draft>')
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
