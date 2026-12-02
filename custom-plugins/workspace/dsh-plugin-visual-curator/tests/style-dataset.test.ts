import { test } from 'node:test'
import assert from 'node:assert/strict'
import sharp from 'sharp'
import { readFile } from 'node:fs/promises'
import { z } from 'zod'
import { serviceFixture } from './helpers/service-fixture.ts'
import { createHash } from 'node:crypto'
import { dataOf } from '../src/host/runtime.ts'
import { referenceDetailInstruction } from '../src/host/analysis-selection.ts'
import { datasetOrganizationInstruction } from '../src/host/dataset-organization-prompt.ts'
import { searchQueryPlanningGuidanceV6, searchQueryPlanningGuidanceV8 } from '../src/host/search-guidance.ts'
import { styleAnalysisSchema } from '../src/shared/style-analysis.ts'
import { fileChecksum } from '../src/domain/repository.ts'
import { createCuratorStore } from '../src/client/store.ts'
import { draftArgs, exportStyleDataset, publishStyle, suggestedRules, resultId } from '../src/client/workbench-actions.ts'

const identity = z.object({ id: z.string() })
const handle = z.object({ runId: z.string() })
async function imported(f: Awaited<ReturnType<typeof serviceFixture>>, count = 1) {
  const style = identity.parse(await f.action('style-create', { name: 'Local style', operationId: 'create' }))
  const files = []
  for (let index = 0; index < count; index++) {
    const bytes = await sharp({ create: { width: 80, height: 40, channels: 3, background: { r: index * 10, g: 100, b: 50 } } }).png().toBuffer()
    files.push({ name: `local-${index}.png`, mime: 'image/png', base64: bytes.toString('base64'), role: index === count - 1 && count > 1 ? 'negative' : 'positive', intent: 'overall', dimensions: [] })
  }
  await f.action('reference-import', { operationId: 'import', styleId: style.id, expectedRevision: 1, files })
  return style.id
}

test('local API analysis summarizes every batch and exports traceable machine observations beside confirmed rules', async () => {
  const f = await serviceFixture(); await f.service.initialize()
  try {
    const styleId = await imported(f, 10)
    const args = { styleId, operationId: 'dataset-analysis', buildDataset: true }
    const started = handle.parse(await f.action('reference-analyze', args)); await f.jobs.drain()
    const run = f.domain.require('run', started.runId)
    assert.equal(run.status, 'completed', JSON.stringify(dataOf(run).error))
    assert.deepEqual(f.http.operations, ['analyze:', 'analyze:', 'analyze:', 'summarize:'])
    const analysis = styleAnalysisSchema.parse(dataOf(run).checkpoint.styleAnalysis)
    assert.equal(analysis.observationPromptVersion, 'visual-curator-reference-v5')
    assert.equal(analysis.summaryPromptVersion, 'visual-curator-summary-v6')
    assert.equal(analysis.samples.length, 10)
    assert.equal(JSON.parse(f.http.summaryInputs[0]!).samples.length, 10)
    const instruction = z.object({ instruction: z.string() }).parse(JSON.parse(f.http.summaryInputs[0]!)).instruction
    assert.match(instruction, /临床场景采用柔和均匀光.*condition 仅限临床.*暗场戏剧光分支未触发条件，应记入 notApplicableImageVersionIds/)
    assert.match(instruction, /只有临床分支内适用且违反柔光判据的图片才是反证/)
    assert.match(instruction, /只有人工确认且 strength=required 的已启用规则才可表述为硬性检查/)
    assert.match(instruction, /不得在 matchingPrompt 新增硬性条件或把 preferred 升级为必选/)
    assert.match(instruction, /物理介质和环境、相机视点、主体可见范围与空间骨架/)
    assert.match(instruction, /preferred 规则.*没有人工依据时不得升级为 required/)
    assert.match(instruction, /仅选择色彩或光线的局部参考，不得派生主体、构图、视点或场景要求/)
    assert.match(instruction, /searchHints 使用 2 到 4 个英文单词/)
    assert.match(instruction, /不能把水下改成水面或岸边、车外改成仪表盘、户外桌面改成白色摄影棚/)
    assert.equal(f.repository.list('suggestion').length, 1)
    assert.equal(f.domain.require('draft', f.domain.require('style', styleId).draftId).rules.length, 0)
    const snapshot = z.object({ styles: z.array(z.object({ analysis: z.object({ runId: z.string(), stale: z.boolean(), samples: z.array(z.unknown()) }) })) }).parse(await f.action('snapshot'))
    assert.equal(snapshot.styles[0]?.analysis.stale, false)
    assert.equal(snapshot.styles[0]?.analysis.samples.length, 10)
    assert.equal(handle.parse(await f.action('reference-analyze', args)).runId, started.runId)
    assert.equal(f.http.operations.length, 4)
    const draft = f.domain.require('draft', f.domain.require('style', styleId).draftId)
    await f.action('draft-save', { operationId: 'confirm', styleId, expectedRevision: 2, referenceIds: draft.referenceIds, feedbackIds: draft.feedbackIds, conflicts: [], rules: [{ ruleId: 'human-green', statement: 'Prefer muted green.', dimension: 'color', strength: 'preferred', stage: 'source', confirmed: true, condition: '', exceptions: [], supportRefs: draft.referenceIds, counterRefs: [] }] })
    const candidate = identity.parse(await f.action('candidate-create', { operationId: 'candidate', styleId, expectedRevision: 3 }))
    const release = identity.parse(await f.action('style-publish', { operationId: 'publish', styleId, expectedRevision: 4, candidateId: candidate.id }))
    const split = identity.parse(await f.action('split-create', { operationId: 'groups', assignments: f.repository.list('asset').map(asset => ({ familyId: asset.familyId, split: 'learning', groupingConfirmed: true })) }))
    const exportHandle = handle.parse(await f.action('export-start', { operationId: 'export', kind: 'style', purpose: 'reference', releaseId: release.id, splitId: split.id, analysisRunId: run.id })); await f.jobs.drain()
    assert.equal(f.domain.require('run', exportHandle.runId).status, 'completed', JSON.stringify(dataOf(f.domain.require('run', exportHandle.runId)).error))
    const exp = f.repository.list('export')[0]!
    const content = (name: string) => exp.files.find(file => file.name === name)!.content
    assert.equal(content('samples.jsonl').trim().split('\n').length, 10)
    const profile = JSON.parse(content('style-profile.json'))
    assert.equal(profile.analysisRunId, run.id)
    assert.equal(profile.observationPromptVersion, 'visual-curator-reference-v5')
    assert.equal(profile.confirmedRules[0].ruleId, 'human-green')
    assert.equal(profile.modelSummary.status, 'unconfirmed')
    const rows = content('samples.jsonl').trim().split('\n').map(line => JSON.parse(line))
    assert.ok(rows.every(row => row.observationPromptVersion === 'visual-curator-reference-v5'))
    const expected = JSON.parse(await readFile(new URL('./fixtures/style-dataset.expected.json', import.meta.url), 'utf8'))
    assert.deepEqual({ formatVersion: profile.formatVersion, purpose: profile.purpose, modelSummaryStatus: profile.modelSummary.status, model: profile.model, declaredModelVersion: profile.declaredModelVersion, validationStatus: profile.validation.status,
      files: exp.files.map(file => file.name), sampleCount: rows.length, sampleSources: [...new Set(rows.map(row => row.source))], roleCounts: { positive: rows.filter(row => row.importIntent.role === 'positive').length, negative: rows.filter(row => row.importIntent.role === 'negative').length },
      measuredWidthMethod: rows[0].measured.find((row: { field: string }) => row.field === 'width').method, observationDimensions: rows[0].inferred.map((row: { field: string }) => row.field), resourceCount: exp.resources.length, exportMode: exp.mode }, expected)
    assert.ok(content('references.json').includes(analysis.samples[0]!.reference.imageVersionId))
    assert.ok(!JSON.stringify(exp.files).includes('base64'))
    const download = await f.service.resource(new Request(`https://owner.example/api/visual-curator/resource?exportId=${exp.id}`))
    assert.equal(download.status, 200)
    assert.ok((await download.text()).includes('samples.jsonl'))
    for (const file of exp.files) assert.equal(fileChecksum(file.content), file.checksum)
    await assert.rejects(f.service.action({ operation: 'reference-analyze', args: { styleId, operationId: 'agent-cannot-label', buildDataset: true } }, { kind: 'agent', id: 'other', profileId: f.profileId, sessionId: 'unrelated' }, new AbortController().signal), { code: 'owner-denied' })
    const current = f.domain.require('style', styleId)
    await f.action('reference-import', { operationId: 'later-import', styleId, expectedRevision: current.revision, files: [{ name: 'new.png', mime: 'image/png', base64: f.http.image.toString('base64'), role: 'positive', intent: 'overall', dimensions: [] }] })
    const stale = z.object({ styles: z.array(z.object({ analysis: z.object({ stale: z.boolean() }) })) }).parse(await f.action('snapshot'))
    assert.equal(stale.styles[0]?.analysis.stale, true)
    const candidate2 = identity.parse(await f.action('candidate-create', { operationId: 'candidate2', styleId, expectedRevision: current.revision + 1 }))
    const release2 = identity.parse(await f.action('style-publish', { operationId: 'publish2', styleId, expectedRevision: current.revision + 2, candidateId: candidate2.id }))
    await assert.rejects(f.domain.createExport({ operationId: 'mixed-version', exportKind: 'style', purpose: 'reference', releaseId: release2.id, splitId: split.id, analysisRunId: run.id }, f.actor), { code: 'revision-conflict' })
    await assert.rejects(f.domain.createExport({ operationId: 'not-human-training', exportKind: 'classification', purpose: 'training', releaseId: release.id, splitId: split.id, analysisRunId: run.id }, f.actor), { code: 'constraint-conflict' })
    await assert.rejects(f.domain.createExport({ operationId: 'unauthorized-bytes', exportKind: 'style', purpose: 'reference', releaseId: release.id, splitId: split.id, analysisRunId: run.id, mode: 'with-bytes' }, f.actor), { code: 'owner-denied' })
  } finally { await f.cleanup() }
})

test('workbench confirms API suggestions and grouping before exporting a dataset, even when previews are paginated', async () => {
  const f = await serviceFixture(); await f.service.initialize()
  const store = createCuratorStore({ invoke: f.action })
  try {
    const styleId = await imported(f)
    await store.execute('reference-analyze', { styleId, operationId: 'ui-analysis', buildDataset: true }); await f.jobs.drain(); await store.reload()
    await store.reconcileProfile(styleId)
    let snapshot = store.getSnapshot().snapshot!, style = snapshot.styles.find(item => item.styleId === styleId)!
    await assert.rejects(exportStyleDataset(store, style, '', true), /dataset-not-ready/)
    const suggestions = suggestedRules({ ...snapshot, images: [] }, style)
    assert.equal(suggestions.length, 1)
    await store.execute('draft-save', draftArgs(style, suggestions))
    style = store.getSnapshot().snapshot!.styles.find(item => item.styleId === styleId)!
    await publishStyle(store, style)
    snapshot = store.getSnapshot().snapshot!; style = snapshot.styles.find(item => item.styleId === styleId)!
    await assert.rejects(exportStyleDataset(store, style, '', false), /grouping-required/)
    const runId = await exportStyleDataset(store, style, '', true); await f.jobs.drain(); await store.reload()
    assert.equal(f.domain.require('run', runId).status, 'completed')
    const exported = store.getSnapshot().snapshot!.exports.find(item => item.analysisRunId === style.analysis!.runId)!
    assert.equal(exported.releaseId, style.releases.at(-1)!.id)
    assert.ok(f.repository.list('export')[0]!.files.some(file => file.name === 'style-profile.json'))
    assert.match(exported.downloadPath!, /^\/api\/visual-curator\/resource\?exportId=/)
    assert.equal(resultId({ id: exported.exportId }), f.repository.list('export')[0]!.id)
  } finally { store.dispose(); await f.cleanup() }
})

test('exhausted API budget retains per-image observations without claiming a complete style dataset', async () => {
  const f = await serviceFixture(); await f.service.initialize()
  try {
    const styleId = await imported(f)
    f.service.config.limits.maxVisionCalls = 1
    const { runId } = handle.parse(await f.action('reference-analyze', { styleId, operationId: 'limited', buildDataset: true })); await f.jobs.drain()
    const run = f.domain.require('run', runId)
    assert.equal(run.outcome, 'budget-exhausted')
    assert.equal(dataOf(run).counts.observed, 1)
    assert.equal(dataOf(run).checkpoint.styleAnalysis, undefined)
    assert.equal(f.repository.list('observation').length, 1)
    assert.equal(f.repository.list('export').length, 0)
    const snapshot = z.object({ styles: z.array(z.object({ analysis: z.object({ outcome: z.string(), summary: z.unknown().optional() }) })) }).parse(await f.action('snapshot'))
    assert.equal(snapshot.styles[0]!.analysis.outcome, 'budget-exhausted')
    assert.equal(snapshot.styles[0]!.analysis.summary, undefined)
  } finally { await f.cleanup() }
})

for (const mode of ['foreign-summary-evidence', 'incomplete-analysis'] as const) test(`dataset rejects ${mode} without publishing a complete profile`, async () => {
  const f = await serviceFixture(); await f.service.initialize()
  try {
    const styleId = await imported(f); f.http.mode = mode
    const { runId } = handle.parse(await f.action('reference-analyze', { styleId, operationId: mode, buildDataset: true })); await f.jobs.drain()
    const run = f.domain.require('run', runId)
    assert.equal(run.status, 'failed')
    assert.equal(dataOf(run).error?.code, 'vision-invalid-output')
    assert.equal(dataOf(run).checkpoint.styleAnalysis, undefined)
    assert.equal(f.repository.list('suggestion').length, 0)
  } finally { await f.cleanup() }
})

test('new query and observation instructions preserve applicable reference scene structure', () => {
  for (const preserveSubject of [false, true]) {
    const guidance = searchQueryPlanningGuidanceV8(preserveSubject)
    assert.match(guidance, /two to four words/)
    assert.match(guidance, /positive references from their pixels/)
    assert.match(guidance, /physical medium or environment, camera viewpoint, subject visibility/)
    assert.match(guidance, /full body, half body, head only, or frame crop/)
    assert.match(guidance, /foreground, subject and background layers, relative subject scale and empty space/)
    assert.match(guidance, /otter underwater.*underwater otter swimming.*car dark forest road/)
    assert.match(guidance, /must not drift from underwater to surface or shore, from an exterior car view to a dashboard, or from an outdoor table to a white studio/)
    assert.match(guidance, /styleGateAxisFailures/)
    assert.match(guidance, /zero acceptable candidates is a valid outcome/)
    assert.match(guidance, /Color-and-lighting-only references do not authorize subject or composition requirements/)
  }
  assert.match(searchQueryPlanningGuidanceV8(true), /retaining|retain it when shortening/)
  assert.match(searchQueryPlanningGuidanceV8(false), /without forcing incidental reference subjects/)
  const detail = referenceDetailInstruction(true, true)
  assert.match(detail, /AT MOST ONE entry for each dimension/)
  assert.match(detail, /underwater, water surface or shore; outdoor or studio/)
  assert.match(detail, /full body, half body, head only, frame crop and natural occlusion/)
  assert.match(detail, /foreground, subject and background layers, relative subject scale/)
  assert.match(detail, /position and extent of empty space/)
  assert.match(detail, /do not add composition or subject preferences/)
})

test('historical query, reference and dataset prompt variants retain their exact replay text', () => {
  const hash = (text: string) => createHash('sha256').update(text).digest('hex')
  assert.deepEqual([false, true].map(value => hash(searchQueryPlanningGuidanceV6(value))), [
    '29b831a445a517f223f1261b842a3af689e3413ea89f773f803008e75cdeaff4',
    'ac8c258b84bf5fbfc4c47a3bc5e3a5b5f1cc8dfe9b7bf4f5e2f150b4ed8abb8e',
  ])
  assert.deepEqual([false, true].map(value => hash(referenceDetailInstruction(value))), [
    '397d152681abc6b031d41941f3908931b1bd9175e7608800963001ad524fb6d1',
    '85c5374632e99b3aaa95f1638b6d8f8da4351c897e3f679fda231dea7350e3d1',
  ])
  assert.deepEqual([false, true].flatMap(partial => [false, true].flatMap(roleAware => [false, true].map(precise => hash(datasetOrganizationInstruction(partial, roleAware, precise))))), [
    'a091ee6c570dca2be3d9c3530c763244958c5683e5cc7894200c6edc541a5952',
    '1d2cc883cba814f844135df2e94f1a348282185bbc641cc886897154dd4ad289',
    'a304355c2195cf89c36a5fd4ad870f42087496a2db4fe9a519bb8b744cbe6d3a',
    'c30570da0850a551fa0f30fd1d60b2b24fb0fab96018bc6039d1e404f11e7b9f',
    '522903ce7961a6e3556bb1ff9dce8d40ddf9d98b5f809157d5abdc9502cb7e61',
    '65284f1b45bd4af79074a61aaa54402c261408209d3bd907b0839e341034d70d',
    '6bbdaf048da1d8840049649e40a371a8a661d15171926097be5ec2fc4c91741a',
    'd804a6b3c763a43884ec272c3bf51e5ee78d4f2258c93800f3a600d662025e39',
  ])
})
