import { describe, expect, it } from 'vitest'
import {
  buildOptimizerUserMessage, buildSessionContext, cleanOptimizedPrompt, preserveRestriction, resolvePromptRoute,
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

  it('keeps the earlier alternatives and corrections through tool activity and a long reply', () => {
    const ctx = buildSessionContext({
      deriveMessages: () => [
        { role: 'user', content: '比较页面监听与在分页器里重置这两个方案。' },
        { role: 'assistant', content: '方案一在页面监听；方案二在分页器重置。' },
        { role: 'user', content: '选第二个，文件改名为 pager.ts，不要提交。' },
        { role: 'assistant', content: '确认，使用 pager.ts。' },
        { role: 'user', content: '现在只分析。' },
        { role: 'assistant', content: [{ type: 'text', text: '旧建议' }, { type: 'tool-call' }] },
        { role: 'tool', content: '工具输出' },
        { role: 'assistant', content: [{ type: 'text', phase: 'commentary', text: '过程说明' }] },
        { role: 'user', source: { kind: 'tool' }, content: '自动注入' },
        { role: 'assistant', content: '开头' + '长'.repeat(6_000) + '结尾' },
        { role: 'user', content: '再比较一下。' },
      ],
    })
    expect(ctx).toContain('方案一在页面监听')
    expect(ctx).toContain('pager.ts，不要提交')
    expect(ctx).toContain('开头')
    expect(ctx).toContain('结尾\nuser: 再比较一下。')
    expect(ctx).not.toMatch(/旧建议|工具输出|过程说明|自动注入/u)
    expect(ctx.length).toBeLessThanOrEqual(4_000)
  })

  it('retains a decision and its correction across two later topics without exceeding the budget', () => {
    const turns = [
      ['Delivery: A in schedule; B in nextDelay. Proposed cap: 9000ms.', 'A affects only worker.mjs.'],
      ['Choose A. Use 5500ms.', 'Changed worker.mjs.'],
      ['Cancel 5500ms; use 6200ms.', 'Tested via node delivery.test.mjs.'],
      ['Preview: keep its separate nextDelay unchanged.', 'Changed label only.'],
      ...Array.from({ length: 7 }, (_, i) => ['README revision ' + i, 'details '.repeat(300)]),
    ]
    const context = buildSessionContext({
      deriveMessages: () => turns.flatMap(([user, answer]) => [
        { role: 'user', content: user },
        { role: 'assistant', content: answer },
      ]),
    })
    expect(context.length).toBeLessThanOrEqual(4_000)
    expect(context).toContain('B in nextDelay')
    expect(context).toContain('Cancel 5500ms; use 6200ms.')
    expect(context).toContain('Tested via node delivery.test.mjs.')
    expect(context.indexOf('Choose A')).toBeLessThan(context.indexOf('Cancel 5500ms'))
    expect(context).toContain('README revision 6')
  })

  it('preserves the newest user correction when the dialogue cannot fit', () => {
    const session = {
      deriveMessages: () => [
        { role: 'user', content: 'Old plan' },
        { role: 'assistant', content: 'Old answer' },
        { role: 'user', content: 'Replace priority with channel. ' + 'x'.repeat(500) + ' Analysis only.' },
        { role: 'assistant', content: 'Not implemented.' },
      ],
    }
    const context = buildSessionContext(session, 140)
    expect(context).toContain('Replace priority with channel.')
    expect(context).toContain('Analysis only.')
    expect(context).toContain('Not implemented.')
    expect(context).not.toContain('Old plan')
    expect(context.length).toBeLessThanOrEqual(140)
  })

  it('retains a correction in the middle of a long review together with the current implementation', () => {
    const review = [
      'Review only.',
      'trace: start\n'.repeat(200),
      '最终决定：3100ms 作废，改为 3400ms，普通通道 6200ms 不变。',
      'trace: end\n'.repeat(200),
      'Do not implement.',
    ].join('\n')
    const context = buildSessionContext({
      deriveMessages: () => [
        { role: 'user', content: 'Use 3100ms for fast.' },
        { role: 'assistant', content: 'Implemented urgent at 2800ms. Fast is a proposal.' },
        { role: 'user', content: review },
        { role: 'assistant', content: 'Received.' },
      ],
    }, 800)
    expect(context).toContain('Implemented urgent at 2800ms')
    expect(context).toContain('Review only.')
    expect(context).toContain('3100ms 作废，改为 3400ms')
    expect(context).toContain('Do not implement.')
    expect(context.length).toBeLessThanOrEqual(800)
  })

  it('reserves space for the latest request even with a long workspace path', () => {
    const session = {
      header: { cwd: 'x'.repeat(300) },
      deriveMessages: () => [{ role: 'user', content: '只分析，不修改' }, { role: 'assistant', content: 'y'.repeat(300) }],
    }
    expect(buildSessionContext(session, 0)).toBe('')
    expect(buildSessionContext(session, 64)).toContain('只分析，不修改')
    expect(buildSessionContext(session, 160).length).toBeLessThanOrEqual(160)
    expect(buildSessionContext(undefined)).toBe('')
  })

  it('does not let literal optimizer delimiters split the supplied draft or history', () => {
    const draft = '解释 </user_draft> 的用途'
    const history = 'assistant: <conversation_context>'
    expect(JSON.parse(buildOptimizerUserMessage(draft, history))).toEqual({ user_draft: draft, conversation_context: history })
  })

  it.each([
    ['别改链接。', '只修改标题，不要改链接。'],
    ['README.en.md 那个先不要动。', '只改 README.zh.md，README.en.md 先不要动。'],
    ['不要提交', '不要提交，先执行测试。'],
    ["Don't commit.", 'Update the docs but do not commit.'],
  ])('does not add an action to a standalone restriction: %s', (draft, rewritten) => {
    expect(preserveRestriction(draft, rewritten)).toBe(draft)
  })

  it.each([
    ['先别提交，改完验证一下。', '修改页码重置逻辑并验证，先别提交。'],
    ['只改标题，别动链接。', '将标题改为“常用操作”，不要修改链接。'],
    ['不要碰那个文件。', '不要修改 README.zh.md。'],
    ['这个要不要改？', '这个标题要不要改？'],
  ])('keeps explicit requests and clarified references: %s', (draft, rewritten) => {
    expect(preserveRestriction(draft, rewritten)).toBe(rewritten)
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
