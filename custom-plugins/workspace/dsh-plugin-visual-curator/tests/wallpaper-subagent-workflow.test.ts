/** This explicit seven-item focal set stresses scheduling; it does not judge which cosmetics are visually primary in a real photo. */
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'
import sharp from 'sharp'
import { z } from 'zod'
import type { WallpaperInspectionSessions } from '../src/host/native-wallpaper-inspection.ts'
import { dataOf, specOf } from '../src/host/runtime.ts'
import { resolveWallpaperProcessing, wallpaperRepairPolicySchema } from '../src/shared/wallpaper-policy.ts'
import { wallpaperStateSchema } from '../src/shared/wallpaper.ts'
import { serviceFixture } from './helpers/service-fixture.ts'
import { wallpaperFixtureResponse } from './helpers/wallpaper-response.ts'

const descriptorSchema = z.object({ outputSchema: z.object({ properties: z.record(z.string(), z.unknown()) }).passthrough(), input: z.object({
  images: z.array(z.object({ imageVersionId: z.string(), role: z.string() })),
}).passthrough() }).passthrough()
const measurementRow = z.object({ cropImageVersionId: z.string(), edge: z.string(), entityId: z.string().optional() }).passthrough()
const measurementSchema = z.object({ measurements: z.union([z.array(measurementRow), z.record(z.string(), measurementRow)]) })
const initialRects = Array.from({ length: 7 }, (_, index) => ({ x: 0.13 + index * 0.09, y: 0.22 + index * 0.012, width: 0.055, height: 0.2 }))
const measuredRects = initialRects.map(rect => ({ x: rect.x - 0.01, y: rect.y - 0.01, width: rect.width + 0.02, height: rect.height + 0.02 }))

for (const mode of ['reordered', 'unknown', 'three-workers'] as const) test(`wallpaper native inspection scheduling ${mode}`, { timeout: 20_000 }, async t => {
  const thirdStarted = Promise.withResolvers<void>(), secondStarted = Promise.withResolvers<void>()
  const firstWaveStarted = Promise.withResolvers<void>()
  const calls: number[] = [], completions: number[] = [], cancelled: number[] = [], inspected: string[] = []
  let active = 0, peak = 0, releases = 0, workspacePath = ''
  const sourcePlan = (sourceId: string, measured = false) => ({
    version: 1, imageVersionId: sourceId, mode: 'group', subject: 'A user-requested seven-piece product set',
    evidence: 'The isolated scheduling fixture explicitly protects this entire seven-item set as one focal group.', priorities: [], anchors: [], truncations: [], uncertainties: [],
    objectRoles: (measured ? measuredRects : initialRects).map((rect, index) => ({
      entityId: `product-${index}`, name: `Product ${index}`, role: 'primary', rect, sourceEdges: [], safetyClass: 'general',
      evidence: `The independently scripted outline of product ${index}.`,
      sourceIntent: { framing: 'whole', visibility: 'visible', preserve: ['Visible silhouette and all connected parts'], relationships: [] },
    })), regions: [], reason: 'Preserve the complete product arrangement.', editPrompt: 'Extend only the existing background.',
  })
  const inspectionSessions: WallpaperInspectionSessions = {
    preflight: async () => ({ version: 'native-inspection-v1', parentSessionId: randomUUID(), workspaceId: 'isolated-fixture', workspacePath, provider: 'fixture', model: 'fixture' }),
    ensure: async () => {},
    release: async () => { assert.equal(active, 0, 'All in-flight inspections must drain before coordinator release.'); releases++ },
    async ask(binding, request, signal, onMetadata) {
      const descriptor = descriptorSchema.parse(JSON.parse(request.descriptor.inputText))
      const original = descriptor.input.images.find(image => image.role === 'wallpaper-original'); assert.ok(original)
      const group = Number(/:measure:(\d+)$/u.exec(request.descriptor.requestId)?.[1] ?? 0)
      const childSessionId = randomUUID()
      let completed = false
      calls.push(group); active++; peak = Math.max(peak, active)
      await onMetadata?.({ transport: 'native-subagent', childSessionId, parentSessionId: binding.parentSessionId, phase: 'running' })
      const waitFor = async (pending: Promise<void>) => {
        const cancelled = Promise.withResolvers<void>(), abort = () => { cancelled.resolve() }
        signal.addEventListener('abort', abort, { once: true })
        if (signal.aborted) abort()
        try { await Promise.race([pending, cancelled.promise]); signal.throwIfAborted() }
        finally { signal.removeEventListener('abort', abort) }
      }
      try {
        if (group === 2) secondStarted.resolve()
        if (group === 3) thirdStarted.resolve()
        if (mode === 'reordered' && group === 1) await waitFor(thirdStarted.promise)
        if (mode === 'three-workers' && group <= 3) {
          if ([1, 2, 3].every(index => calls.includes(index))) firstWaveStarted.resolve()
          await waitFor(firstWaveStarted.promise)
        }
        if (mode === 'unknown' && group === 1) await waitFor(secondStarted.promise)
        if (mode === 'unknown' && group === 2) {
          if (!signal.aborted) await new Promise<void>(resolve => signal.addEventListener('abort', () => resolve(), { once: true }))
          signal.throwIfAborted()
        }
        assert.ok(request.descriptor.sourceViewGeometry, 'Local measurement arithmetic stays available in the Host audit.')
        const output = wallpaperFixtureResponse({ ...descriptor, input: { ...descriptor.input, usage: request.descriptor.sourceViewGeometry } }, sourcePlan(original.imageVersionId, true))
        if (group > 0) {
          const targets = z.array(z.object({ entityId: z.string(), edge: z.string() })).parse(JSON.parse(z.object({ description: z.string() }).parse(descriptor.outputSchema.properties.measurements).description))
          inspected.push(...targets.map(target => `${target.entityId}:${target.edge}`))
        }
        completions.push(group); completed = true
        if (mode === 'unknown' && group === 1) {
          const measurements = measurementSchema.parse(output).measurements
          return wallpaperFixtureResponse(descriptor, { measurements: Object.values(measurements).map(row => ({
            cropImageVersionId: row.cropImageVersionId, edge: row.edge, ...(row.entityId ? { entityId: row.entityId } : {}),
            status: 'unknown', reason: 'The connected product endpoint is hidden by the fixture occlusion.',
            obstacle: { kind: 'ambiguous-owner', part: 'Connected product endpoint', detail: 'The fixture occlusion hides the connection to the selected product.' },
          })) })
        }
        return output
      } finally {
        active--
        if (!completed) cancelled.push(group)
        await onMetadata?.({ transport: 'native-subagent', childSessionId, parentSessionId: binding.parentSessionId,
          phase: completed ? 'settled' : 'failed', modelRequests: 1 })
      }
    },
  }
  const f = await serviceFixture(undefined, { maxVisionCalls: 12 }, { inspectionSessions }); t.after(() => f.cleanup())
  workspacePath = f.root
  f.service.config.wallpaper.processing = resolveWallpaperProcessing({ sourceInspectionExecution: 'native-subagents-v1', ...(mode === 'three-workers' ? {} : { sourceInspectionConcurrency: 2 }) })
  f.service.config.wallpaper.processing.sourceInspection = undefined
  f.service.config.wallpaper.repairPolicy = wallpaperRepairPolicySchema.parse({})
  f.service.config.wallpaper.maxEditsPerImage = 0; f.service.config.wallpaper.maxReworks = 0
  await f.service.initialize()
  const path = join(f.root, 'seven-products.png')
  await writeFile(path, await sharp({ create: { width: 720, height: 1280, channels: 3, background: '#e6acbb' } }).png().toBuffer())
  let mainCalls = 0
  f.http.request = async (_url, request) => {
    mainCalls++
    const envelope = z.object({ messages: z.array(z.object({ role: z.string(), content: z.union([z.string(), z.array(z.object({ text: z.string().optional() }).passthrough())]) })) })
      .parse(JSON.parse(Buffer.from(request.body ?? []).toString('utf8')))
    const content = envelope.messages.find(message => message.role === 'user')?.content
    assert.ok(Array.isArray(content)); const first = content[0]; assert.ok(first?.text)
    const descriptor = descriptorSchema.parse(JSON.parse(first.text))
    const original = descriptor.input.images.find(image => image.role === 'wallpaper-original'); assert.ok(original)
    assert.equal(descriptor.outputSchema.properties.measurements, undefined, 'Source groups must use the injected native subagent adapter.')
    const output = wallpaperFixtureResponse(JSON.parse(first.text), sourcePlan(original.imageVersionId))
    return { status: 200, headers: { 'content-type': 'application/json' }, bytes: Buffer.from(JSON.stringify({ choices: [{ message: { content: JSON.stringify(output) }, finish_reason: 'stop' }] })) }
  }
  const { runId } = z.object({ runId: z.string() }).parse(await f.action('direct-crop-start', {
    operationId: `native-scheduler-${mode}`, name: mode, source: { kind: 'local', files: [{ path, name: 'seven-products.png' }] },
  }))
  await f.jobs.drain()
  const run = f.domain.require('run', runId), state = wallpaperStateSchema.parse(dataOf(run).checkpoint.wallpaper), item = state.items[0]
  assert.ok(item)
  const frozen = z.object({ processing: z.object({ sourceInspectionExecution: z.string(), sourceInspectionConcurrency: z.number() }) }).parse(specOf(run).fixed.wallpaper)
  assert.deepEqual(frozen.processing, { sourceInspectionExecution: 'native-subagents-v1', sourceInspectionConcurrency: mode === 'three-workers' ? 3 : 2 })
  assert.equal(peak, mode === 'three-workers' ? 3 : 2, 'The admitted source groups overlap up to the frozen worker limit.')
  assert.equal(active, 0); assert.equal(releases, 1)
  assert.equal(item.attempts.some(attempt => !!attempt.generation), false)
  assert.notEqual(item.status, 'passed')
  assert.equal(dataOf(run).budget.vision, mainCalls + calls.length, 'Cancelled dispatched groups retain their vision reservation.')
  const committedMeasurements = f.repository.list('request').filter(request => request.runId === runId && request.state === 'committed').flatMap(request => {
    const record = z.object({ bundle: z.object({ inputText: z.string() }), output: z.unknown() }).parse(request.data)
    const descriptor = z.object({ outputSchema: z.object({ properties: z.record(z.string(), z.unknown()) }) }).parse(JSON.parse(record.bundle.inputText))
    if (!descriptor.outputSchema.properties.measurements) return []
    const required = z.object({ type: z.literal('object'), required: z.array(z.string()) }).parse(descriptor.outputSchema.properties.measurements).required
    const output = z.object({ measurements: z.record(z.string(), measurementRow) }).parse(record.output)
    assert.deepEqual(Object.keys(output.measurements).sort(), [...required].sort(), 'Committed receipts retain the exact wire object for schema-based replay.')
    return [output]
  })
  assert.ok(committedMeasurements.length)
  if (mode === 'unknown') {
    assert.deepEqual([...calls].sort((a, b) => a - b), [1, 2])
    assert.deepEqual(completions, [1]); assert.deepEqual(cancelled, [2])
    assert.equal(item.status, 'needs-review'); assert.equal(item.failedStep, 'planning')
    assert.equal(item.reason, 'The connected product endpoint is hidden by the fixture occlusion.')
    assert.equal(item.attempts.length, 0)
    assert.equal(state.budgetStopped, false)
    assert.ok(f.repository.list('request').some(request => request.runId === runId && request.state === 'outcome-unknown'))
  } else {
    assert.deepEqual(calls.filter(group => group > 0).sort((a, b) => a - b), [1, 2, 3, 4])
    if (mode === 'reordered') assert.ok(completions.indexOf(2) < completions.indexOf(1), 'Group two must return before group one.')
    assert.deepEqual([...new Set(inspected)].sort(), initialRects.flatMap((_rect, index) => ['left', 'top', 'right', 'bottom'].map(edge => `product-${index}:${edge}`)).sort())
    const plan = item.attempts[0]?.plan
    assert.ok(plan, JSON.stringify({ item, calls, completions }))
    for (const [index, rect] of measuredRects.entries()) {
      const actual = plan.objectRoles?.find(object => object.entityId === `product-${index}`)?.rect
      assert.ok(actual)
      for (const axis of ['x', 'y', 'width', 'height'] as const) assert.ok(Math.abs(actual[axis] - rect[axis]) < 1e-8, `${index}.${axis}: group receipts must remain associated with their original entity.`)
    }
  }
})
