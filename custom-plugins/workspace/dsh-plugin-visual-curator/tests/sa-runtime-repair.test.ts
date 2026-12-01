/** Saved image resources and crop representations keep their own lifetime and admission rules. */
import assert from 'node:assert/strict'
import test from 'node:test'
import { mkdtemp, rm } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { tmpdir } from 'node:os'
import { setImmediate } from 'node:timers/promises'
import sharp from 'sharp'
import { AssetFiles } from '../src/media/assets.ts'
import { MediaError } from '../src/media/errors.ts'
import { decodeVisionReview } from '../src/media/vision.ts'
import { createConversationFeedback } from '../src/client/conversation-feedback.ts'
import { readScheduledPipeline, scheduledPipelinePrompt, scheduledPipelineSchema } from '../src/shared/scheduled-pipeline.ts'

test('rendered PNG admission preserves pixels without raising the external import limit', async () => {
  const root = await mkdtemp(join(tmpdir(), 'vc-rendered-admission-'))
  try {
    const png = await sharp({ create: { width: 40, height: 30, channels: 3, background: 'red' } }).png().toBuffer()
    const files = new AssetFiles(root, { maxFileBytes: png.length - 1, maxPixels: 100000, maxDimension: 1000, previewMaxDimension: 32, maxStorageBytes: 1024 * 1024 })
    await assert.rejects(files.importBytes(png, 'image/png'), error => error instanceof MediaError && error.code === 'invalid-input')
    const rendered = await files.importBytes(png, 'image/png', undefined, 'rendered')
    assert.deepEqual(await files.read(rendered.originalBlob), png)
    assert.equal(rendered.normalized.width, 40)
    assert.equal(rendered.normalized.height, 30)
    assert.equal(files.limits.maxFileBytes, png.length - 1)
  } finally {
    assert.equal(dirname(root), tmpdir())
    await rm(root, { recursive: true, force: true })
  }
})

test('review rejection identifies the out-of-frame region and its exact constraint', () => {
  assert.throws(() => decodeVisionReview({ ruleResults: [{ ruleId: 'rule', status: 'satisfied', source: 'inferred', reason: 'Visible', evidenceImageVersionIds: ['candidate'], region: { x: 0, y: 0.42, width: 1, height: 0.6 } }], cropPotential: 'direct', preferenceScores: [], taskRelevance: 'relevant' }, { requestId: 'review', taskBrief: 'Inspect the image', stage: 'source', rules: [], images: [] }), error => {
    assert.ok(error instanceof MediaError)
    assert.ok(error.diagnostics?.issues.some(issue => issue.includes('ruleResults.0.region') && issue.includes('y + height <= 1')))
    return true
  })
})

test('terminal conversation images renew once at expiry and do not loop on an unchanged expired receipt', async context => {
  let now = 1000, reads = 0
  context.mock.method(Date, 'now', () => now)
  const timers: { work(): void; delay: number; active: boolean }[] = []
  const store = createConversationFeedback({
    schedule(work, delay) { const timer = { work, delay, active: true }; timers.push(timer); return () => { timer.active = false } },
    async invoke(operation) {
      if (operation === 'session-open') return { sessionToken: 'channel', expiresAt: 100000, pollIntervalMs: 10 }
      reads++
      return { runId: 'run', owner: { kind: 'session', sessionId: 'owner' }, kind: 'search', status: 'completed', counts: {}, warnings: [], resourceExpiresAt: 1500, results: [{ imageVersionId: 'image', name: 'Image', previewPath: `/api/visual-curator/resource?imageVersionId=image&sessionToken=resource-${reads}` }] }
    },
  })
  const close = store.watch('owner', 'run')
  try {
    await setImmediate()
    assert.equal(store.source('owner').getSnapshot().runs.run?.run?.resourceExpiresAt, 1500)
    const timer = timers.find(timer => timer.active)
    assert.ok(timer)
    assert.equal(timer.delay, 501)
    now = 1501; timer.active = false; timer.work()
    await setImmediate()
    assert.equal(reads, 2)
    const refreshed = store.source('owner').getSnapshot().runs.run?.run?.results[0]
    assert.ok(refreshed)
    assert.match(refreshed.previewPath, /resource-2$/)
    assert.equal(timers.filter(timer => timer.active).length, 0)
  } finally { close(); store.dispose() }
})

test('saved S/A templates preserve explicit API-key and Codex image routes', () => {
  for (const imageProvider of ['visual-curator-openai', 'autoflow-codex']) {
    const config = scheduledPipelineSchema.parse({ version: 1, grades: ['S'], maxImagesPerRun: 1, targetCountPerImage: 4, workspaceId: 'workspace', taskBrief: 'Find matching photos', conversationModel: { provider: 'native', model: 'text' }, visionModel: { provider: 'native', model: 'vision' }, imageRoute: { imageProvider, imageSourceId: 'chosen-account', imageModel: 'chosen-image-model' } })
    assert.deepEqual(readScheduledPipeline(scheduledPipelinePrompt(config)).imageRoute, config.imageRoute)
  }
})
