/** Saved observations become selectable preferences without analysis, task, or historical-record writes. */
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { z } from 'zod'
import { ModelProfiles } from '../src/domain/model-profile.ts'
import { compileStyleInstructions } from '../src/host/style-execution.ts'
import { searchSubjectGuidance } from '../src/host/search-guidance.ts'
import { planSearch } from '../src/host/search-planning.ts'
import { RunEngine, dataOf, toJson } from '../src/host/runtime.ts'
import { StructuredVisionProvider, type VisionInput } from '../src/media/vision.ts'
import { profileSelectionSchema } from '../src/shared/profile-selection.ts'
import { serviceFixture } from './helpers/service-fixture.ts'

test('the complete rule catalog preserves choices and enables subject observations only by explicit selection', async () => {
  const f = await serviceFixture()
  try {
    const request = f.http.request.bind(f.http)
    f.http.request = async (url, options) => {
      const result = await request(url, options)
      if (!url.startsWith('https://vision.example.test')) return result
      const envelope = z.object({ choices: z.array(z.object({ message: z.object({ content: z.string() }) })) }).parse(JSON.parse(Buffer.from(result.bytes).toString('utf8')))
      const message = envelope.choices[0]?.message; assert.ok(message)
      const output = z.record(z.string(), z.unknown()).parse(JSON.parse(message.content))
      const subject = 'Child playing violin outdoors.'
      if (output.observations) {
        const observations = z.array(z.object({ imageVersionId: z.string(), dimensions: z.array(z.json()) })).parse(output.observations)
        output.observations = observations.map(row => ({ ...row, dimensions: [...row.dimensions, { dimension: 'subject', observation: subject, uncertain: true }, { dimension: 'lighting', observation: 'Backlight direction cannot be established.', uncertain: true }] }))
      }
      if (output.dimensions) {
        const dimensions = z.array(z.object({ supportImageVersionIds: z.array(z.string()) }).passthrough()).parse(output.dimensions), evidence = dimensions[0]?.supportImageVersionIds; assert.ok(evidence)
        output.dimensions = [...dimensions, { dimension: 'subject', description: subject, consistency: 'insufficient', supportImageVersionIds: evidence, counterImageVersionIds: [] }]
        const rules = z.array(z.json()).parse(output.suggestedRules)
        output.suggestedRules = [...rules, { statement: 'Prefer outdoor musical activities.', dimension: 'subject', strength: 'reference-only', stage: 'source', supportImageVersionIds: evidence, counterImageVersionIds: [], notApplicableImageVersionIds: [], condition: '', exceptions: [] }]
        const organization = z.object({ groups: z.array(z.json()), selections: z.array(z.json()) }).parse(output.organization)
        output.organization = { ...organization, selections: [...organization.selections, { ruleIndex: rules.length, enabled: false, groupId: null, reason: 'Optional theme, not an automatic style requirement.' }] }
      }
      message.content = JSON.stringify(output)
      return { ...result, bytes: Buffer.from(JSON.stringify(envelope)) }
    }
    await f.service.initialize()
    const { id: styleId } = z.object({ id: z.string() }).parse(await f.action('style-create', { operationId: 'catalog-style', name: 'Rule catalog' }))
    await f.action('reference-import', { operationId: 'catalog-reference', styleId, expectedRevision: 1, files: [{ name: 'source.png', mime: 'image/png', base64: f.http.image.toString('base64'), role: 'positive', intent: 'overall', dimensions: [] }] })
    const { runId } = z.object({ runId: z.string() }).parse(await f.action('reference-analyze', { operationId: 'catalog-analysis', styleId, buildDataset: true }))
    await f.jobs.drain()
    const profiles = new ModelProfiles(f.domain), original = profiles.current(styleId, f.actor); assert.ok(original)
    const stored = JSON.stringify(original), calls = f.http.operations.length, runs = f.repository.list('run').length
    const catalog = profiles.ruleOptions(original), projected = z.object({ profile: profileSelectionSchema }).parse(await f.action('profile-current', { styleId })).profile
    assert.equal(projected.options.length, catalog.length)
    assert.deepEqual(catalog.filter(option => option.enabled).map(option => option.rule.ruleId), original.options.filter(option => option.enabled).map(option => option.rule.ruleId))
    const subject = catalog.find(option => option.rule.statement === 'Child playing violin outdoors.'); assert.ok(subject)
    assert.equal(subject.enabled, false)
    assert.equal(subject.reason, 'subject-only', 'Uncertain local details must not disable an explicit subject preference supported by an actual reference')
    assert.equal(subject.rule.supportRefs.length, 1)
    assert.equal(catalog.filter(option => option.rule.statement === subject.rule.statement).length, 1)
    const unknown = catalog.find(option => option.rule.dimension === 'lighting'); assert.ok(unknown)
    assert.equal(unknown.reason, 'no-evidence')
    await assert.rejects(f.action('profile-save', { operationId: 'unknown-catalog-rule', styleId, analysisRunId: runId, expectedProfileId: original.id, changes: [{ ruleId: unknown.rule.ruleId, enabled: true }] }), { code: 'constraint-conflict' })
    assert.equal(JSON.stringify(f.domain.require('modelProfile', original.id)), stored)
    assert.equal(f.http.operations.length, calls)
    assert.equal(f.repository.list('modelProfile').length, 1)
    const referenceOnly = catalog.find(option => option.rule.strength === 'reference-only'); assert.ok(referenceOnly)
    const saved = z.object({ id: z.string() }).parse(await f.action('profile-save', { operationId: 'choose-subject', styleId, analysisRunId: runId, expectedProfileId: original.id, changes: [{ ruleId: subject.rule.ruleId, enabled: true }, { ruleId: referenceOnly.rule.ruleId, enabled: true }] }))
    const selected = f.domain.require('modelProfile', saved.id)
    assert.ok(selected.rules.some(rule => rule.ruleId === subject.rule.ruleId && rule.strength === 'preferred'))
    assert.ok(selected.rules.some(rule => rule.ruleId === referenceOnly.rule.ruleId && rule.strength === 'preferred'))
    assert.deepEqual(selected.recipe, original.recipe)
    assert.ok(compileStyleInstructions(selected).includes(subject.rule.statement))
    const guidance = searchSubjectGuidance(selected)
    assert.ok(guidance.includes(subject.rule.statement))
    assert.ok(guidance.includes('without dropping an explicitly selected subject'))
    assert.equal(searchSubjectGuidance(original), '')
    assert.equal(f.http.operations.length, calls)
    assert.equal(f.repository.list('run').length, runs)
    assert.equal(JSON.stringify(f.domain.require('modelProfile', original.id)), stored)
    const result = { allSavedDimensionsExposed: true, observationDeduplication: true, newOptionsUnchecked: true, currentChoicesRetained: true, uncertainObservationSelectable: false, uncertainSubjectPreferenceSelectable: true, selectedSubjects: selected.rules.filter(rule => rule.dimension === 'subject').map(rule => ({ statement: rule.statement, strength: rule.strength })), originalProfileUnchanged: true, additionalModelCalls: 0, additionalRuns: 0, recipeUnchanged: true }
    assert.deepEqual(result, JSON.parse(await readFile(new URL('./fixtures/profile-rule-catalog.expected.json', import.meta.url), 'utf8')))
    const planningInputs: VisionInput[] = []
    class PlanningVision extends StructuredVisionProvider {
      protected override async invoke(input: VisionInput) { planningInputs.push(input); return { queries: ['child violin outdoors'], rationale: 'Keep the explicitly selected child and music theme.' } }
    }
    const vision = new PlanningVision({ endpoint: 'https://offline-planner.example.test', model: 'offline-planner', supportsMultiImage: true, maxImages: 4, maxImageBytes: 100000, maxRequestBytes: 100000, maxOutputTokens: 1024, temperature: 0 })
    const engine = new RunEngine(f.repository, f.jobs), config = { ...f.service.config, limits: { ...f.service.config.limits, maxVisionCalls: 1, maxSearchPages: 2 } }
    const planned = await engine.create({ kind: 'search', config, input: { taskBrief: 'Find a related subject.', queries: ['child outdoors'], targetCount: 1 }, fixed: { release: toJson(selected), executionInstructions: compileStyleInstructions(selected), output: { kind: 'preview' } }, specDigest: 'isolated-subject-plan' }, f.actor, async ctx => {
      const next = await planSearch(ctx, f.domain, vision)
      assert.deepEqual(next.spec.input.queries, ['child violin outdoors'])
      assert.equal(next.spec.config.limits.maxSearchPages, 2)
      return 'target-met'
    }, 'isolated-subject-plan')
    await f.jobs.drain()
    assert.equal(f.domain.require('run', planned.id).status, 'completed', JSON.stringify(dataOf(f.domain.require('run', planned.id)).error))
    assert.equal(planningInputs.length, 1)
    const prompt = z.object({ requirement: z.string(), maxQueries: z.number() }).parse(JSON.parse(planningInputs[0]!.taskBrief))
    assert.ok(prompt.requirement.includes('Child playing violin outdoors.'))
    assert.ok(prompt.requirement.includes('Never restore an unselected subject'))
    assert.equal(prompt.maxQueries, 2)
    assert.equal(f.http.operations.length, calls)
  } finally { await f.cleanup() }
})
