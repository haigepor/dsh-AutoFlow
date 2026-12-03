import test from 'node:test'
import assert from 'node:assert/strict'
import { Context } from '@deepseek-ai/cordis'
import * as Tools from '../src/host/tools.ts'
import * as Skill from '../src/host/skill.ts'
import { safeFailure } from '../src/host/plugin.ts'
import { CuratorError } from '../src/shared/errors.ts'

test('saved tools and skill entries load with their original configuration without injecting services', async () => {
  const ctx = new Context()
  const { apply: applyTools, ...toolEntry } = Tools
  const { apply: applySkill, ...skillEntry } = Skill
  try {
    for (const group of ['all', 'read', 'curate', 'export']) await ctx.plugin({ ...toolEntry, apply: (_ctx: Context, _config: ReturnType<typeof Tools.Config.parse>) => applyTools() }, Tools.Config.parse({ group }))
    await ctx.plugin({ ...skillEntry, apply: (_ctx: Context, _config: ReturnType<typeof Skill.Config.parse>) => applySkill() }, Skill.Config.parse({ skill: 'visual-image-search' }))
  } finally { await ctx.fiber.dispose() }
})

test('safe adapter failures retain structured cross-bundle codes and discard untrusted errors', () => {
  const safe = safeFailure(new CuratorError('revision-conflict', 'feedback', 'This record changed.', { suggestedAction: 'Refresh.' }))
  assert.equal(safe.code, 'revision-conflict'); assert.equal(safe.retryable, false)
  const anotherBundle = Object.assign(new Error('private diagnostic'), { code: 'owner-denied', stage: 'authorization', retryable: false, safeMessage: 'This record is unavailable.', suggestedAction: 'Use the original Session.' })
  assert.equal(safeFailure(anotherBundle).code, 'owner-denied')
  const unsafe = safeFailure(new Error('Bearer secret-key https://cdn.invalid/?signature=private'))
  assert.equal(unsafe.code, 'operation-failed')
  assert.doesNotMatch(JSON.stringify(unsafe), /Bearer|secret-key|signature|cdn\.invalid/)
})
