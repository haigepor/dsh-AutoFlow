/** Practical acceptance exercises real Host actions, saved pixels and bounded corrective work. */
import assert from 'node:assert/strict'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { createHash } from 'node:crypto'
import { test, type TestContext } from 'node:test'
import sharp from 'sharp'
import { z } from 'zod'
import { Context } from '@deepseek-ai/cordis'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { JobId } from '@deepseek-ai/dsh-jobs'
import type { ImageAttachmentRef, SaveImageAttachment } from '@deepseek-ai/dsh-attachment'
import LlmRuntime, { type ImageGenerationRequest, type ImageGenerationTask, type ImageGenerationTaskId } from '@deepseek-ai/dsh-llm'
import LocalAttachmentStore from '../../../../packages/attachment/attachment-local/src/index.ts'
import { contentDigest } from '../src/domain/repository.ts'
import { dataOf, specOf, toJson } from '../src/host/runtime.ts'
import { MediaError } from '../src/media/errors.ts'
import { wallpaperGeometry } from '../src/shared/wallpaper-geometry.ts'
import { claritySettingsSchema } from '../src/shared/clarity.ts'
import { backgroundResolutionSettingsSchema } from '../src/shared/background-resolution.ts'
import { resolveWallpaperProcessing, wallpaperProcessingSchema, wallpaperRepairPolicySchema } from '../src/shared/wallpaper-policy.ts'
import { wallpaperStateSchema, wallpaperAttemptSchema, wallpaperSettingsSchema, wallpaperStoredSourceReviewV4Schema, wallpaperPromptBundleSchema, wallpaperViewSchema, wallpaperVerdict } from '../src/shared/wallpaper.ts'
import { runSchema } from '../src/shared/model.ts'
import { serviceFixture } from './helpers/service-fixture.ts'
import { wallpaperFixtureResponse } from './helpers/wallpaper-response.ts'
import { wallpaperRecovery } from '../src/client/wallpaper-recovery.ts'

// A clean visual review allows up to 24 px of jitter; 1006 is 26 px above the 1032 px safe edge.
type Outcome = 'minor' | 'major' | 'seam' | 'unknown' | 'pass' | 'coarse-layout' | 'aspect-layout' | 'near-layout' | 'relative-layout' | 'near-right-layout' | 'missing-primary' | 'car-outside' | 'car-left-estimate' | 'car-left-measured' | 'high-layout-estimate' | 'high-redraw-with-room' | 'top-beyond-jitter' | 'top-measured'
const receipt = z.object({ runId: z.string() })
const bodyRect = { x: 0.25, y: 0.4, width: 0.45, height: 0.32 }
const historicalProcessing = resolveWallpaperProcessing({ detailReview: undefined, acceptance: { version: 'practical-v2', nearBoundaryRecheck: {} } })
const legacyPlacement = wallpaperProcessingSchema.parse({ ...historicalProcessing, acceptance: { version: 'practical-v2', expansionReview: { version: 'expansion-first-v1' } } })
const historicalPracticalReview = { version: 'wallpaper-review-source-v4', text: 'Compare the supplied actual output with its original. Return the requested compact practical-v2 JSON with actualLayout, defects, uncertainties, sourcePreservation and sourceStyle. Locate the frozen primary identities in the actual output and report visible damage or uncertainty independently. This frozen protocol does not request original-visible size calibration.' } as const

async function workflow(t: TestContext, outcomes: Outcome[], lowOfficialResolution = false, correctCompanion = false, holdSuccessfulReceipt = false, holdInitialPlan = false, referenceCase: 'bird' | 'short-subject' | 'large-jpeg' | 'automobile' | 'attachment-rejected' | 'transparent-subscription' | 'native-seam' | 'isolated-seam' | 'full-span-edge' | 'wide-source-estimate' | 'unknown-source-estimate' | 'wide-abstract' | 'relative-then-edge' = 'bird', freezeHistoricalReview = true, generationInputProtocol: 'current' | 'historical-original-only' = 'current') {
  let exportDirectory: string
  const f = await serviceFixture(undefined, referenceCase === 'large-jpeg' ? { maxImportBytes: 20 * 1024 * 1024, maxReferenceBytes: 20 * 1024 * 1024, maxPixels: 80_000_000, previewMaxDimension: 512 } : {}, { pickLocalPaths: async () => [exportDirectory] })
  exportDirectory = f.root
  const context = new Context(), llm = new LlmRuntime(context), attachments = new LocalAttachmentStore(context, { dshHome: f.root, ...(referenceCase === 'attachment-rejected' ? { maxImageBytes: 1 } : {}) })
  const submittedImages: { mediaType: string; bytes: number; digest: string }[] = []
  const admittedInputs = new Map<ImageAttachmentRef['attachmentId'], SaveImageAttachment>()
  const requests: ImageGenerationRequest[] = []
  const saveImages = attachments.saveImages.bind(attachments)
  attachments.saveImages = async inputs => {
    submittedImages.push(...inputs.map(input => ({ mediaType: input.mediaType, bytes: input.data.byteLength, digest: createHash('sha256').update(input.data).digest('hex') })))
    const references = await saveImages(inputs)
    inputs.forEach((input, index) => {
      const reference = references[index]; assert.ok(reference)
      admittedInputs.set(reference.attachmentId, input)
    })
    return references
  }
  t.after(async () => { try { await f.cleanup() } finally { await context.fiber.dispose() } })
  f.host.llm = llm; f.host.attachments = attachments
  // Existing cases retain their local-review protocol; current admission is exercised separately below.
  f.service.config.wallpaper.processing = historicalProcessing
  f.service.config.wallpaper.repairPolicy = wallpaperRepairPolicySchema.parse({})
  f.service.config.wallpaper.imageProvider = lowOfficialResolution ? 'visual-curator-openai' : 'isolated-practical-images'
  f.service.config.wallpaper.imageModel = 'isolated-model'
  context.effect(() => llm.registerImageProvider(f.service.config.wallpaper.imageProvider, {
    listModels: async () => [{ id: 'isolated-model', name: 'Isolated images' }],
    async generate() { throw new Error('The fixture supplies explicit startImageGeneration receipts.') },
  }))
  f.service.config.wallpaper.decision = { version: 'wallpaper-decision-v1', enabled: false, maxRoundsPerImage: 2, maxDetailRequests: 1 }
  f.service.config.wallpaper.clarity = claritySettingsSchema.parse({ enabled: false })
  const transparentSubscription = referenceCase === 'transparent-subscription'
  const nativeSeam = referenceCase === 'native-seam'
  const isolatedSeam = referenceCase === 'isolated-seam'
  const fullSpanEdge = referenceCase === 'full-span-edge'
  const wideAbstract = referenceCase === 'wide-abstract'
  const relativeThenEdge = referenceCase === 'relative-then-edge'
  const observedSourceRect = fullSpanEdge ? { x: 0.25, y: 0.195, width: 0.5, height: 0.42 } : referenceCase === 'short-subject' ? { x: 0.1, y: 0.3, width: 0.8, height: 0.4 } : { x: 0.1, y: 0.1, width: 0.8, height: 0.8 }
  const pairedSubjects = [
    { entityId: 'bird', name: 'Bird', rect: { x: 0.13, y: 0.39, width: 0.26, height: 0.37 } },
    { entityId: 'drink', name: 'Drink', rect: { x: 0.6, y: 0.34, width: 0.27, height: 0.42 } },
  ]
  f.service.config.wallpaper.backgroundResolution = backgroundResolutionSettingsSchema.parse({ enabled: transparentSubscription || nativeSeam || wideAbstract })
  let source: Buffer
  if (referenceCase === 'large-jpeg') {
    const pixels = Buffer.alloc(6000 * 3000 * 3)
    let seed = 0x13579bdf
    for (let index = 0; index < pixels.length; index++) { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; pixels[index] = seed >>> 24 }
    source = await sharp(pixels, { raw: { width: 6000, height: 3000, channels: 3 } }).withMetadata({ orientation: 6 }).jpeg({ quality: 80 }).toBuffer()
  } else source = await sharp({ create: { width: fullSpanEdge ? 1845 : wideAbstract ? 1672 : 1000, height: fullSpanEdge ? 3280 : wideAbstract ? 941 : 1600, channels: 3, background: '#c9d4ca' } }).png().toBuffer()
  const filename = referenceCase === 'large-jpeg' ? 'large-original.jpg' : 'bird-original.png'
  const path = join(f.root, filename); await writeFile(path, source)
  const tasks = new Map<string, ImageGenerationTask>(), generated: Buffer[] = [], reviews: string[] = [], reviewRequests: { requestId: string; roles: string[]; nativeSeamScreen: boolean }[] = [], fixtureErrors: string[] = []
  let plans = 0
  let confirmationArrival: (() => void) | undefined
  llm.getImageGeneration = async handle => {
    const task = tasks.get(handle.id)
    if (!task) throw Object.assign(new Error('This isolated provider has no saved receipt.'), { code: 'IMAGE_GENERATION_NOT_FOUND' })
    if (holdSuccessfulReceipt) throw new MediaError('remote-timeout', 'wallpaper-edit', true, 'The completed image receipt is temporarily unavailable.', 'Retry the saved receipt after the provider recovers.')
    return task
  }
  llm.startImageGeneration = async request => {
    requests.push(request)
    const subject = await sharp({ create: { width: 800, height: 1000, channels: 3, background: '#b89658' } }).png().toBuffer()
    const incomplete = transparentSubscription && generated.length === 0
    const background = sharp({ create: { width: 1845, height: 3280, channels: incomplete ? 4 : 3, background: incomplete ? '#00000000' : generated.length ? '#507260' : '#456b55' } })
    let layer = { input: subject, left: 480, top: 1350 }
    if (nativeSeam && (!generated.length || outcomes[1] === 'seam') || (isolatedSeam || fullSpanEdge) && !generated.length) {
      const run = f.repository.list('run').find(row => specOf(row).input.workflow === 'wallpaper-direct-v1'); assert.ok(run)
      const item = wallpaperStateSchema.parse(dataOf(run).checkpoint.wallpaper).items[0]; assert.ok(item?.originalId)
      const attempt = item.attempts.at(-1); assert.ok(attempt)
      const settings = wallpaperSettingsSchema.parse(specOf(run).fixed.wallpaper)
      const original = f.domain.require('imageVersion', item.originalId)
      const target = wallpaperGeometry(original.geometry, attempt.plan, settings, settings.sourceIntentPolicy).target
      assert.ok(target.left >= 0 && target.top >= 0 && target.left + target.width <= 1845 && target.top + target.height <= 3280, JSON.stringify(target))
      if (fullSpanEdge) {
        assert.equal(target.left, 0)
        assert.equal(target.width, settings.width)
        assert.ok(target.top > 8)
        const joint = await sharp({ create: { width: target.width, height: settings.height - target.top, channels: 3, background: '#d9babb' } }).png().toBuffer()
        layer = { input: joint, left: target.left, top: target.top }
      } else if (isolatedSeam) {
        const w = Math.floor(target.width / 2), h = Math.floor(target.height * 2 / 3)
        const path = `M0 0C${w} 0 ${w} ${h} 0 ${h}Z`
        const isolated = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><path d="${path}" fill="#d9babb"/></svg>`)
        layer = { input: isolated, left: target.left, top: target.top + 32 }
      } else {
        const stripe = await sharp({ create: { width: target.width, height: target.height, channels: 3, background: '#d9babb' } }).png().toBuffer()
        layer = { input: stripe, left: target.left, top: target.top }
      }
    }
    const full = await (wideAbstract && generated.length ? background : background.composite([layer])).png().toBuffer()
    const pixels = lowOfficialResolution || transparentSubscription || nativeSeam || wideAbstract ? await sharp(full).resize(936, 1664).png().toBuffer() : full
    generated.push(pixels)
    const original = await attachments.saveFile({ data: pixels, name: 'complete-provider-canvas.png' })
    const [preview] = await attachments.saveImages([{ data: pixels, mediaType: 'image/png' }]); assert.ok(preview)
    const task: ImageGenerationTask = { id: request.id, provider: request.provider, model: request.model, taskId: brandString<ImageGenerationTaskId>('isolated-practical-' + generated.length), state: 'succeeded', images: [{ original, preview }] }
    tasks.set(request.id, task)
    return task
  }
  const send = f.http.request.bind(f.http)
  f.http.request = async (url, request) => {
    if (!url.startsWith('https://vision.example.test')) return send(url, request)
    const messages = z.object({ messages: z.array(z.object({ role: z.string(), content: z.union([z.string(), z.array(z.object({ text: z.string().optional() }).passthrough())]) })) }).parse(JSON.parse(Buffer.from(request.body!).toString('utf8'))).messages
    const content = messages.find(message => message.role === 'user')!.content; assert.ok(Array.isArray(content))
    const wire = JSON.parse(content[0]!.text!)
    const descriptor = z.object({ input: z.object({ operation: z.string(), requestId: z.string(), images: z.array(z.object({ imageVersionId: z.string(), role: z.string() })) }), outputSchema: z.object({ properties: z.record(z.string(), z.unknown()), $defs: z.record(z.string(), z.unknown()).optional() }) }).parse(wire)
    const input = descriptor.input, original = input.images.find(image => image.role === 'wallpaper-original'); assert.ok(original)
    const measuredSource = input.requestId.endsWith(':source-and-actual:layout-confirm')
    const safetyCrop = input.requestId.endsWith(':safety-crops')
    const placementCrop = input.requestId.endsWith(':placement-crops-v2')
    const cropOnly = placementCrop || safetyCrop && !descriptor.outputSchema.properties.review
    const measuredRect = { x: 0.18, y: 0.13, width: 0.61, height: 0.51 }
    const sourceEstimate = referenceCase === 'wide-source-estimate' || referenceCase === 'unknown-source-estimate'
    const resolveSchema = (value: unknown): unknown => {
      const reference = z.object({ $ref: z.string().startsWith('#/$defs/') }).safeParse(value)
      return reference.success ? descriptor.outputSchema.$defs?.[reference.data.$ref.slice('#/$defs/'.length)] : value
    }
    const reviewSchema = measuredSource || safetyCrop && !cropOnly ? { ...z.object({ properties: z.record(z.string(), z.unknown()), required: z.array(z.string()).optional() }).parse(resolveSchema(descriptor.outputSchema.properties.review)), $defs: descriptor.outputSchema.$defs } : descriptor.outputSchema
    let output: object
    if (input.operation === 'wallpaper-plan') {
      if (descriptor.outputSchema.properties.objectRoles) plans++
      const rect = observedSourceRect
      output = { version: 1, imageVersionId: original.imageVersionId, mode: 'single', subject: 'Bird', evidence: 'One main bird is visible.', priorities: [], anchors: ['Soft natural woodland background.'], truncations: [], uncertainties: [],
        objectRoles: [{ entityId: 'bird', name: 'Bird', role: 'primary', safetyClass: referenceCase === 'automobile' ? 'automobile' : 'general', evidence: 'The visible main subject is the focal object.', rect, sourceEdges: [] }], regions: [{ entityId: 'bird', name: 'Bird body', role: 'subject', rect }], reason: 'Keep the main subject prominent below the upper band.', editPrompt: 'Extend the original soft woodland light and natural foliage around the focal subject.' }
      if (wideAbstract) output = { ...output, mode: 'abstract', subject: 'Continuous paper ribbons', evidence: 'The full image is a repeating texture.', anchors: ['Overlapping paper ribbons.'], regions: [], objectRoles: [] }
      if (relativeThenEdge) output = { ...output, mode: 'group', subject: 'Bird and drink', evidence: 'Two independent co-primary objects sit next to one another.',
        objectRoles: pairedSubjects.map(subject => ({ ...subject, role: 'primary', safetyClass: 'general', evidence: 'This is one of two co-primary objects.', sourceEdges: [] })),
        regions: pairedSubjects.map(subject => ({ ...subject, role: 'subject' })),
      }
      if (correctCompanion && plans > 1) output = { ...output, mode: 'group', objectRoles: [
        { entityId: 'bird', name: 'Bird', role: 'primary', safetyClass: 'general', evidence: 'One of two co-focal foreground birds.', rect, sourceEdges: [] },
        { entityId: 'companion', name: 'Companion bird', role: 'primary', safetyClass: 'general', evidence: 'The smaller companion independently participates in the portrait.', rect: { x: 0.1, y: 0.4, width: 0.25, height: 0.3 }, sourceEdges: [] },
      ], regions: [{ entityId: 'bird', name: 'Bird body', role: 'subject', rect }, { entityId: 'companion', name: 'Companion body', role: 'subject', rect: { x: 0.1, y: 0.4, width: 0.25, height: 0.3 } }] }
      if (holdInitialPlan) output = { ...output, mode: plans === 1 ? 'uncertain' : 'group', objectRoles: [
        { entityId: 'bird', name: 'Main bird', role: 'primary', safetyClass: 'general', evidence: 'One source co-primary.', rect: { x: 0.25, y: 0.1, width: 0.35, height: 0.6 }, sourceEdges: [] },
        { entityId: 'companion', name: 'Companion bird', role: 'primary', safetyClass: 'general', evidence: 'A second source co-primary.', rect: { x: 0.1, y: 0.35, width: 0.25, height: 0.35 }, sourceEdges: [] },
        { entityId: 'jelly', name: 'Fruit jelly', role: 'primary', safetyClass: 'general', evidence: 'A small independently featured co-primary.', rect: { x: 0.65, y: 0.65, width: 0.2, height: 0.2 }, sourceEdges: [] },
      ], regions: [
        { entityId: 'bird', name: 'Main bird body', role: 'subject', rect: { x: 0.25, y: 0.1, width: 0.35, height: 0.6 } },
        { entityId: 'companion', name: 'Companion body', role: 'subject', rect: { x: 0.1, y: 0.35, width: 0.25, height: 0.35 } },
        { entityId: 'jelly', name: 'Fruit jelly body', role: 'subject', rect: { x: 0.65, y: 0.65, width: 0.2, height: 0.2 } },
      ] }
    } else {
      assert.equal(input.operation, 'wallpaper-review', 'No extra analysis or decision request is needed')
      if (cropOnly) assert.deepEqual(Object.keys(reviewSchema.properties), ['boundaryCrops'])
      else assert.equal(z.object({ const: z.string() }).parse(resolveSchema(reviewSchema.properties.protocol)).const, 'practical-v2')
      assert.equal(reviewSchema.properties.checks, undefined)
      const instructions = messages.flatMap(message => typeof message.content === 'string' ? [message.content] : message.content.flatMap(part => part.text ? [part.text] : [])).join('\n')
      assert.equal(instructions.includes('checks严格只有八项'), false)
      assert.equal(instructions.includes('subjectIntegrity必须'), false)
      const roles = input.images.map(image => image.role)
      const edgeConfirmation = input.requestId.endsWith(':actual-edge:layout-confirm')
      if (input.requestId.includes(':final-review:') && !safetyCrop) assert.deepEqual(roles, ['actual-wallpaper', 'wallpaper-original', 'wallpaper-native-reference-only'])
      else if (placementCrop) assert.deepEqual(roles, ['actual-wallpaper', 'wallpaper-original', 'actual-wallpaper-detail-only', 'actual-wallpaper-detail-only'])
      else if (edgeConfirmation || safetyCrop) {
        assert.ok(roles.includes('actual-wallpaper-detail-only'))
        assert.ok(roles.includes('wallpaper-original'))
        assert.ok(instructions.includes('borderlineRegions'))
      } else if (input.requestId.endsWith(':layout-confirm')) assert.deepEqual([...roles].sort(), [
        'actual-wallpaper', ...(instructions.includes('borderlineRegions') ? ['actual-wallpaper-detail-only'] : []), 'wallpaper-layout-only', 'wallpaper-original',
      ])
      else if (nativeSeam || isolatedSeam || fullSpanEdge || wideAbstract) assert.deepEqual(roles.slice(0, 2), ['actual-wallpaper', 'wallpaper-original'])
      else if (transparentSubscription) assert.deepEqual(roles, ['actual-wallpaper', 'wallpaper-original', ...(input.requestId.includes(':final-review:') ? ['wallpaper-native-reference-only'] : roles.includes('wallpaper-layout-only') ? ['wallpaper-layout-only'] : [])])
      else assert.deepEqual(roles, ['actual-wallpaper', 'wallpaper-original', ...(roles.includes('wallpaper-layout-only') ? ['wallpaper-layout-only'] : [])])
      reviewRequests.push({ requestId: input.requestId, roles, nativeSeamScreen: instructions.includes('nativeSeamScreen') })
      const actual = input.images.find(image => image.role === 'actual-wallpaper'); assert.ok(actual)
      reviews.push(actual.imageVersionId)
      if (input.requestId.endsWith(':layout-confirm') && confirmationArrival) {
        const arrived = confirmationArrival; confirmationArrival = undefined; arrived()
        const signal = request.signal; assert.ok(signal)
        await new Promise<never>((_resolve, reject) => {
          const aborted = () => reject(signal.reason)
          signal.addEventListener('abort', aborted, { once: true })
          if (signal.aborted) aborted()
        })
      }
      const outcome = outcomes.shift(); assert.ok(outcome, `Every actual review has one explicitly scripted observation: ${input.requestId}`)
      const run = f.repository.list('run').find(row => input.requestId.startsWith(row.id + ':')); assert.ok(run)
      const current = wallpaperStateSchema.parse(dataOf(run).checkpoint.wallpaper).items.find(item => item.originalId === original.imageVersionId)?.attempts.at(-1); assert.ok(current)
      const sourceGeometry = f.domain.require('imageVersion', original.imageVersionId).geometry
      const positioned = (rect: typeof bodyRect) => ({ x: (current.plan.placement.left + rect.x * sourceGeometry.width * current.plan.placement.scale) / 1845, y: (current.plan.placement.top + rect.y * sourceGeometry.height * current.plan.placement.scale) / 3280, width: rect.width * sourceGeometry.width * current.plan.placement.scale / 1845, height: rect.height * sourceGeometry.height * current.plan.placement.scale / 3280 })
      const bird = current.plan.objectRoles?.find(object => object.entityId === 'bird'); assert.ok(bird || wideAbstract)
      const positionedBody = bird ? positioned(sourceEstimate ? measuredRect : bird.rect) : bodyRect
      const carLeft = outcome === 'car-left-estimate' ? 0.135 : 0.145
      const actualRect = outcome === 'car-outside' ? { x: 0.1, y: 0.44, width: 0.8, height: 0.2 }
        : outcome === 'car-left-estimate' || outcome === 'car-left-measured' ? { ...positionedBody, x: carLeft, width: positionedBody.x + positionedBody.width - carLeft }
        : outcome === 'top-beyond-jitter' || outcome === 'top-measured' ? { ...positionedBody, y: (outcome === 'top-beyond-jitter' ? 1006 : 1046) / 3280 }
        : outcome === 'high-layout-estimate' ? { ...positionedBody, y: 0.322, height: 0.34 }
        : outcome === 'high-redraw-with-room' ? { ...positionedBody, y: positionedBody.y + positionedBody.height / 2 - 0.066 - 0.22, height: 0.44 }
        : outcome === 'coarse-layout' ? { ...bodyRect, x: 0.465, width: 0.49 }
        : outcome === 'aspect-layout' ? { ...positionedBody, x: positionedBody.x + positionedBody.width * 0.3, width: positionedBody.width * 0.4 }
        : outcome === 'near-layout' ? { ...positionedBody, x: 258 / 1845 - positionedBody.width * 0.031 } : positionedBody
      output = { reviewVersion: 'wallpaper-review-source-v4', protocol: 'practical-v1', sourceImageVersionId: original.imageVersionId, outputImageVersionId: actual.imageVersionId, mode: wideAbstract ? 'abstract' : 'single', subject: wideAbstract ? 'Continuous paper ribbons' : 'Bird', actualLayout: { regions: bird ? [{ entityId: 'bird', name: 'Bird body', role: 'subject', scope: 'core', safetyClass: 'general', rect: actualRect }] : [] },
        defects: outcome === 'minor' ? [{ kind: 'style-change', severity: 'minor', reason: 'Natural added leaves remain consistent with the woodland style.' }] : outcome === 'major' ? [{ kind: 'duplicate-subject', severity: 'major', reason: 'An extra independent bird duplicates the focal subject.', outputRect: { x: 0.7, y: 0.55, width: 0.2, height: 0.2 } }] : outcome === 'seam' ? [{ kind: 'collage-seam', severity: 'major', reason: 'Paired hard lines visibly cut the scene into a central patch.', outputRect: { x: 0.12, y: 0.29, width: 0.06, height: 0.45 } }] : [],
        uncertainties: outcome === 'unknown' ? ['The eye detail cannot be confirmed from the available final pixels.'] : [] }
      if (safetyCrop && outcome === 'unknown') output = { ...output, actualLayout: { regions: [] } }
      if (relativeThenEdge) output = { ...output, mode: 'group', subject: 'Bird and drink', actualLayout: { regions: pairedSubjects.map(subject => {
        const rect = positioned(subject.rect)
        if (subject.entityId === 'bird') return { ...subject, role: 'subject', scope: 'core', safetyClass: 'general', rect }
        const observed = outcome === 'relative-layout' ? { ...rect, x: rect.x - 175 / 1845 }
          : outcome === 'near-right-layout' ? { ...rect, width: (1587 / 1845 - rect.x) / 0.966 }
          : edgeConfirmation ? { ...rect, width: 1577 / 1845 - rect.x } : rect
        return { ...subject, role: 'subject', scope: 'core', safetyClass: 'general', rect: observed }
      }) } }
      if (correctCompanion && plans > 1 && bird) output = { ...output, mode: 'group', actualLayout: { regions: [
          { entityId: 'bird', name: 'Bird body', role: 'subject', scope: 'core', rect: positioned(bird.rect) },
        ...(outcome === 'missing-primary' ? [] : current.plan.objectRoles?.filter(object => object.entityId === 'companion').map(object => ({ entityId: object.entityId, name: object.name, role: 'subject', scope: 'core', rect: positioned(object.rect) })) ?? []),
      ] } }
      if (holdInitialPlan) output = { ...output, mode: 'group', actualLayout: { regions: [
        ...current.plan.objectRoles?.map(object => ({ entityId: object.entityId, name: object.name, role: 'subject', scope: 'core', rect: positioned(object.rect) })) ?? [],
      ] } }
    }
    if (input.operation === 'wallpaper-review' && reviewSchema.properties.sourceMeasurements !== undefined) {
      const sourceSubjects = wideAbstract ? [] : relativeThenEdge ? pairedSubjects : holdInitialPlan ? [
        { entityId: 'bird', rect: { x: 0.25, y: 0.1, width: 0.35, height: 0.6 } },
        { entityId: 'companion', rect: { x: 0.1, y: 0.35, width: 0.25, height: 0.35 } },
        { entityId: 'jelly', rect: { x: 0.65, y: 0.65, width: 0.2, height: 0.2 } },
      ] : [
        { entityId: 'bird', rect: sourceEstimate ? measuredRect : observedSourceRect },
        ...(correctCompanion && plans > 1 ? [{ entityId: 'companion', rect: { x: 0.1, y: 0.4, width: 0.25, height: 0.3 } }] : []),
      ]
      output = { ...output, sourceMeasurements: { sourceImageVersionId: original.imageVersionId, measurements: sourceSubjects.map(subject => referenceCase === 'unknown-source-estimate'
        ? { entityId: subject.entityId, result: 'unknown', reason: 'The independently scripted original edge is unresolved.' }
        : { entityId: subject.entityId, result: 'measured', rect: subject.rect, reason: 'Independent original-only fixture observation; this rectangle is not inferred from the output or current placement.' }) } }
    }
    const response = wallpaperFixtureResponse(measuredSource ? { ...wire, outputSchema: reviewSchema } : wire, output, f.repository.list('imageVersion'))
    const data = measuredSource ? { sourceMeasurements: { sourceImageVersionId: original.imageVersionId, measurements: relativeThenEdge
      ? pairedSubjects.map(({ entityId, rect }) => ({ entityId, result: 'measured', rect, reason: 'Only the visible object belongs inside the original rectangle.' })) : referenceCase === 'wide-source-estimate'
      ? [{ entityId: 'bird', result: 'measured', rect: measuredRect, reason: 'Only the visible object belongs inside the original rectangle.' }]
      : [{ entityId: 'bird', result: 'unknown', reason: 'No independent source measurement was scripted.' }] }, review: response } : response
    return { status: 200, headers: { 'content-type': 'application/json' }, bytes: Buffer.from(JSON.stringify({ choices: [{ message: { content: JSON.stringify(data) }, finish_reason: 'stop' }] })) }
  }
  const scriptedRequest = f.http.request.bind(f.http)
  f.http.request = async (url, request) => {
    try { return await scriptedRequest(url, request) }
    catch (error) { fixtureErrors.push(String(error)); throw error }
  }
  await f.service.initialize()
  const start = async (waitForCompletion = true) => {
    const historical = freezeHistoricalReview && f.service.config.wallpaper.processing?.detailReview === undefined
    const startJob = f.jobs.start
    let historicalJob: Parameters<typeof startJob>[0] | undefined
    if (historical) f.jobs.start = spec => { historicalJob = spec; return brandString<JobId>('isolated-frozen-practical-job') }
    const { runId } = receipt.parse(await f.action('direct-crop-start', { operationId: 'isolated-practical-start', name: 'Practical woodland wallpaper', source: { kind: 'local', files: [{ path, name: filename }] } }))
    if (historical) {
      const run = f.domain.require('run', runId), spec = specOf(run)
      const frozen = wallpaperSettingsSchema.parse(spec.fixed.wallpaper)
      frozen.clarity = f.service.config.wallpaper.clarity
      frozen.backgroundResolution = f.service.config.wallpaper.backgroundResolution
      delete frozen.compositionPolicy
      if (frozen.sourceIntentPolicy?.alignment === 'subject-fill-v1') {
        frozen.sourceIntentPolicy = { ...frozen.sourceIntentPolicy, boundaryInspection: 'projected-crop-v1' }
        if (relativeThenEdge) {
          delete frozen.sourceIntentPolicy.wholeSubjectSafety
          delete frozen.sourceIntentPolicy.outlineVerification
          delete frozen.sourceIntentPolicy.peripheralFrameAdaptation
        }
      }
      const prompts = wallpaperPromptBundleSchema.parse({ ...z.record(z.string(), z.unknown()).parse(spec.fixed.prompts), review: historicalPracticalReview })
      const generationFixed = { ...spec.fixed }
      if (frozen.backgroundResolution?.enabled || isolatedSeam || fullSpanEdge) delete generationFixed.resolutionPolicy
      if (generationInputProtocol === 'historical-original-only') {
        generationFixed.completeCanvasInputPolicy = 'sole-original-v1'
        delete generationFixed.expansionPreviewPrompt
        delete generationFixed.sourceAlignmentReview
      }
      const fixed = { ...generationFixed, wallpaper: toJson(frozen), prompts: toJson(prompts), promptDigest: contentDigest(prompts), criticalBoundaryReview: 'localized-v1' }
      const record = runSchema.parse({ ...run, spec: toJson({ ...spec, fixed, specDigest: contentDigest({ kind: spec.kind, config: spec.config, input: spec.input, fixed }) }) })
      const aggregateId = 'run:' + runId, manifest = f.repository.manifest(aggregateId); assert.ok(manifest)
      await f.repository.commit({ aggregateId, expectedRevision: manifest.revision, operationId: 'freeze-historical-local-review', request: { criticalBoundaryReview: fixed.criticalBoundaryReview }, records: [record], state: { runId } })
      assert.ok(historicalJob)
      f.jobs.start = startJob
      startJob(historicalJob)
    }
    if (waitForCompletion) await f.jobs.drain()
    return runId
  }
  const state = (runId: string) => wallpaperStateSchema.parse(dataOf(f.domain.require('run', runId)).checkpoint.wallpaper)
  const pixelDigest = async (bytes: Uint8Array) => createHash('sha256').update(await sharp(Buffer.from(bytes)).removeAlpha().toColourspace('srgb').raw().toBuffer()).digest('hex')
  const verifyPositionedInput = async (runId: string, generationIndex: number) => {
    const item = state(runId).items[0], attempt = item?.attempts[generationIndex], request = requests[generationIndex]
    assert.ok(item?.originalId && attempt?.canvasId && request?.mask)
    const input = attempt.generationInput; assert.ok(input?.version === 'wallpaper-edit-input-v10')
    assert.deepEqual(input.references.map(reference => reference.role), ['canvas', 'subject-detail'])
    assert.equal(request.background, 'opaque')
    const [master, detail] = request.references; assert.ok(master && detail)
    assert.deepEqual(input.references.map(({ attachmentId, width, height }) => ({ attachmentId, width, height })), request.references.map(({ attachmentId, width, height }) => ({ attachmentId, width, height })))
    assert.equal(input.mask.attachmentId, request.mask.attachmentId)
    const masterInput = admittedInputs.get(master.attachmentId), detailInput = admittedInputs.get(detail.attachmentId)
    assert.ok(masterInput && detailInput)
    const canvas = f.domain.require('imageVersion', attempt.canvasId), original = f.domain.require('imageVersion', item.originalId)
    const settings = wallpaperSettingsSchema.parse(specOf(f.domain.require('run', runId)).fixed.wallpaper)
    assert.deepEqual([canvas.geometry.width, canvas.geometry.height], [settings.width, settings.height])
    // Compare the real pre-admission pixels; normalization may encode and resize the provider reference as JPEG.
    assert.equal(await pixelDigest(masterInput.data), await pixelDigest(await f.files.read(canvas.blob)))
    const subjects = attempt.plan.regions.filter(region => region.role === 'subject'), subject = subjects[0]
    assert.ok(subject && subjects.length === 1)
    const rect = subject.rect, left = Math.floor(rect.x * original.geometry.width), top = Math.floor(rect.y * original.geometry.height)
    const right = Math.ceil((rect.x + rect.width) * original.geometry.width), bottom = Math.ceil((rect.y + rect.height) * original.geometry.height)
    assert.deepEqual(input.references[1].sourceRect, { x: left / original.geometry.width, y: top / original.geometry.height, width: (right - left) / original.geometry.width, height: (bottom - top) / original.geometry.height })
    const expectedDetail = await sharp(Buffer.from(await f.files.read(original.blob))).extract({ left, top, width: right - left, height: bottom - top }).png().toBuffer()
    assert.equal(await pixelDigest(detailInput.data), await pixelDigest(expectedDetail))
    for (const reference of request.references) {
      const stored = await attachments.readImage(reference), digest = createHash('sha256').update(stored.data).digest('hex')
      assert.equal(reference.attachmentId, 'sha256:' + digest)
      assert.ok(generated.slice(0, generationIndex).every(previous => createHash('sha256').update(previous).digest('hex') !== digest), 'A correction must not use the rejected provider frame as its source')
    }
    const { data, info } = await sharp(await readFile(attachments.fileHostPath(request.mask))).ensureAlpha().raw().toBuffer({ resolveWithObject: true })
    assert.deepEqual([info.width, info.height], [master.width, master.height])
    assert.deepEqual([input.mask.width, input.mask.height], [master.width, master.height])
    assert.ok(data.some((alpha, index) => index % info.channels === 3 && alpha === 0), 'Exposed background remains editable')
    for (const region of wallpaperGeometry(original.geometry, attempt.plan, settings, settings.sourceIntentPolicy).regions.filter(region => region.role !== 'anchor')) {
      const x0 = Math.max(0, Math.ceil(region.left / settings.width * info.width)), y0 = Math.max(0, Math.ceil(region.top / settings.height * info.height))
      const x1 = Math.min(info.width, Math.floor((region.left + region.width) / settings.width * info.width)), y1 = Math.min(info.height, Math.floor((region.top + region.height) / settings.height * info.height))
      assert.ok(x1 > x0 && y1 > y0)
      let minimumAlpha = 255
      for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) minimumAlpha = Math.min(minimumAlpha, data.readUInt8((y * info.width + x) * info.channels + 3))
      assert.equal(minimumAlpha, 255, `${region.name} must remain protected throughout its projected region`)
    }
  }
  const verifyOriginalOnlyInput = async (runId: string, generationIndex: number) => {
    const item = state(runId).items[0], attempt = item?.attempts[generationIndex], request = requests[generationIndex]
    assert.ok(item?.originalId && attempt && request)
    const input = attempt.generationInput; assert.ok(input?.version === 'wallpaper-edit-input-v4')
    assert.deepEqual(input.references.map(reference => reference.role), ['original'])
    assert.equal(request.mask, undefined)
    assert.equal(request.references.length, 1)
    const reference = request.references[0]; assert.ok(reference)
    const admitted = admittedInputs.get(reference.attachmentId); assert.ok(admitted)
    const original = f.domain.require('imageVersion', item.originalId), asset = f.domain.require('asset', original.assetId)
    assert.ok(asset.originalBlob)
    assert.equal(createHash('sha256').update(admitted.data).digest('hex'), createHash('sha256').update(await f.files.read(asset.originalBlob)).digest('hex'))
  }
  const verifyResizedOutput = async (runId: string, generationIndex: number) => {
    const item = state(runId).items[0], attempt = item?.attempts[generationIndex], scripted = generated[generationIndex]
    assert.ok(attempt?.generatedImageId && attempt.outputId && scripted)
    assert.equal(attempt.backgroundResolution, undefined)
    const native = f.domain.require('imageVersion', attempt.generatedImageId), delivered = f.domain.require('imageVersion', attempt.outputId)
    const nativeBytes = await f.files.read(native.blob), actual = await f.files.read(delivered.blob)
    const expectedNative = await sharp(scripted).removeAlpha().toColourspace('srgb').raw().toBuffer()
    assert.deepEqual(await sharp(nativeBytes).removeAlpha().toColourspace('srgb').raw().toBuffer(), expectedNative)
    assert.equal(delivered.geometry.width, 1845); assert.equal(delivered.geometry.height, 3280)
    const expected = await sharp(scripted).resize(1845, 3280, { fit: 'fill' }).toColourspace('srgb').raw().toBuffer()
    assert.deepEqual(await sharp(actual).raw().toBuffer(), expected)
  }
  const diagnostics = () => JSON.stringify({ fixtureErrors, reviewRequests, requests: f.repository.list('request').map(row => ({ state: row.state, diagnostics: z.object({ diagnostics: z.unknown().optional() }).parse(row.data).diagnostics })) })
  const holdNextConfirmation = () => {
    const arrived = Promise.withResolvers<void>()
    confirmationArrival = arrived.resolve
    return arrived.promise
  }
  return { f, start, state, generated, tasks, requests, reviews, reviewRequests, outcomes, plans: () => plans, diagnostics, releaseReceipt: () => { holdSuccessfulReceipt = false }, holdNextConfirmation, source, submittedImages, attachmentLimit: attachments.imageLimits.maxImageBytes, verifyPositionedInput, verifyOriginalOnlyInput, verifyResizedOutput }
}

for (const local of ['top-measured', 'top-beyond-jitter', 'unknown'] as const) test(`disabled review measures only the violated top before an available rework: ${local}`, async t => {
  const w = await workflow(t, ['top-beyond-jitter', local, ...(local === 'top-beyond-jitter' ? ['pass' as const] : [])])
  w.f.service.config.wallpaper.processing = resolveWallpaperProcessing()
  w.f.service.config.wallpaper.maxEditsPerImage = 2
  w.f.service.config.wallpaper.maxReworks = 1
  const runId = await w.start(), item = w.state(runId).items[0]; assert.ok(item, w.diagnostics())
  const calls = w.reviewRequests.filter(request => request.requestId.endsWith(':safety-crops'))
  assert.equal(calls.length, 1, JSON.stringify({ status: item.status, reason: item.reason, errorCode: item.errorCode, generated: w.generated.length }) + w.diagnostics())
  const request = w.f.repository.list('request').find(row => z.object({ bundle: z.object({ requestId: z.literal(calls[0]!.requestId) }) }).safeParse(row.data).success); assert.ok(request)
  const bundle = z.object({ bundle: z.object({ inputText: z.string() }) }).parse(request.data).bundle
  const input = z.object({ input: z.object({ usage: z.object({ borderlineRegions: z.array(z.object({ edge: z.string() })) }) }) }).parse(JSON.parse(bundle.inputText))
  assert.deepEqual([...new Set(input.input.usage.borderlineRegions.map(region => region.edge))], ['top'])
  assert.equal(w.plans(), 1)
  assert.equal(w.generated.length, local === 'top-beyond-jitter' ? 2 : 1)
  if (local === 'unknown') { assert.equal(item.status, 'needs-review'); assert.equal(item.reason, 'boundary-review-unavailable'); return }
  assert.equal(item.status, 'passed', w.diagnostics())
  assert.deepEqual(w.outcomes, [])
})

test('disabled review holds the saved output when the pre-rework safety budget is exhausted', async t => {
  const w = await workflow(t, ['top-beyond-jitter'])
  w.f.service.config.wallpaper.processing = resolveWallpaperProcessing()
  w.f.service.config.wallpaper.maxEditsPerImage = 2
  w.f.service.config.wallpaper.maxReworks = 1
  w.f.service.config.limits.maxVisionCalls = 3
  const runId = await w.start(), item = w.state(runId).items[0]; assert.ok(item, w.diagnostics())
  assert.equal(item.status, 'needs-review', JSON.stringify({ reason: item.reason, errorCode: item.errorCode, generated: w.generated.length }) + w.diagnostics())
  assert.equal(item.reason, 'boundary-review-unavailable')
  assert.equal(w.generated.length, 1)
  assert.equal(w.reviewRequests.filter(request => request.requestId.endsWith(':safety-crops')).length, 0)
})

for (const outcome of ['top-beyond-jitter', 'unknown'] as const) test(`disabled local review preserves the first full-frame failure without requesting more image evidence: ${outcome}`, async t => {
  const w = await workflow(t, [outcome])
  w.f.service.config.wallpaper.processing = resolveWallpaperProcessing()
  w.f.service.config.wallpaper.maxEditsPerImage = 1
  w.f.service.config.wallpaper.maxReworks = 0
  const runId = await w.start(), run = w.f.domain.require('run', runId)
  const frozen = wallpaperSettingsSchema.parse(specOf(run).fixed.wallpaper)
  assert.equal(frozen.processing?.detailReview, 'disabled-v1')
  const item = w.state(runId).items[0], attempt = item?.attempts.at(-1)
  assert.ok(item && attempt?.review && attempt.outputId, JSON.stringify({ item, calls: w.reviewRequests }) + w.diagnostics())
  const review = wallpaperStoredSourceReviewV4Schema.parse(attempt.review)
  assert.equal(wallpaperPromptBundleSchema.parse(specOf(run).fixed.prompts).review.sourceMeasurement, 'source-visible-v1')
  assert.equal(review.practicalReview?.sourceMeasurementStatus, 'calibrated')
  assert.equal(item.status, 'needs-review', JSON.stringify({ reason: item.reason, review, calls: w.reviewRequests }))
  assert.notEqual(wallpaperVerdict(review), 'pass')
  if (outcome === 'top-beyond-jitter') {
    assert.equal(review.checks.protection.result, 'violated')
    assert.ok(review.layoutChecks.some(check => check.startsWith('safe-top-overlap:')))
    assert.equal(review.actualLayout.regions[0]?.rect.y, 1006 / 3280)
  } else assert.deepEqual(review.practicalReview?.uncertainties, ['The eye detail cannot be confirmed from the available final pixels.'])
  assert.equal(w.generated.length, 1)
  assert.equal(item.attempts.length, 1)
  assert.deepEqual(w.reviews, [attempt.outputId])
  assert.equal(w.reviewRequests.length, 1)
  assert.ok(w.reviewRequests.every(request => !/:safety-crops|:placement-crops|:layout-confirm|:boundary-detail|:critical-detail/u.test(request.requestId)))
  assert.deepEqual(w.outcomes, [])
  assert.equal(attempt.boundaryReview, undefined)
  assert.equal(review.criticalDetail, undefined)
  assert.equal(attempt.backgroundResolution, undefined)
  const view = wallpaperViewSchema.parse(await w.f.action('wallpaper-read', { sourceRunId: runId, runId }))
  assert.notEqual(wallpaperRecovery(view, item, attempt).kind, 'reinspect')
  assert.equal(w.f.repository.list('selection').length, 0)
  assert.equal(w.f.repository.list('export').length, 0)
})

test('a calibrated source-visible review holds a real aspect failure without the legacy layout confirmation when details are enabled', async t => {
  const w = await workflow(t, ['aspect-layout', 'aspect-layout', 'aspect-layout'], false, false, false, false, 'short-subject', false)
  w.f.service.config.wallpaper.maxEditsPerImage = 1
  w.f.service.config.wallpaper.maxReworks = 0
  const runId = await w.start(), run = w.f.domain.require('run', runId)
  const frozen = wallpaperSettingsSchema.parse(specOf(run).fixed.wallpaper)
  assert.equal(frozen.processing?.detailReview, undefined)
  assert.equal(wallpaperPromptBundleSchema.parse(specOf(run).fixed.prompts).review.sourceMeasurement, 'source-visible-v1')
  const item = w.state(runId).items[0], attempt = item?.attempts.at(-1)
  assert.ok(item && attempt?.review && attempt.outputId, w.diagnostics())
  const checked = wallpaperStoredSourceReviewV4Schema.parse(attempt.review)
  assert.equal(item.status, 'needs-review', item.reason + w.diagnostics())
  assert.ok(checked.layoutChecks.includes('subject-aspect-changed:Bird body'), JSON.stringify(checked.layoutChecks))
  assert.ok(checked.layoutChecks.every(check => !['subject-overflow:', 'safe-top-overlap:', 'critical-outside:'].some(prefix => check.startsWith(prefix))), JSON.stringify(checked.layoutChecks))
  assert.equal(checked.practicalReview?.sourceMeasurementStatus, 'calibrated', JSON.stringify({ calls: w.reviewRequests, practical: checked.practicalReview }))
  assert.equal(checked.practicalReview?.sourceMeasurements?.sourceImageVersionId, item.originalId)
  assert.deepEqual(checked.practicalReview?.sourceMeasurements?.measurements.map(row => row.entityId), ['bird'])
  assert.equal(w.generated.length, 1)
  assert.equal(item.edits, 1)
  assert.equal(item.attempts.length, 1)
  assert.equal(w.reviewRequests.length, 1, JSON.stringify(w.reviewRequests))
  assert.ok(w.reviewRequests.every(request => !/:layout-confirm|:safety-crops|:placement-crops|:boundary-detail|:critical-detail/u.test(request.requestId)))
})

for (const outcome of ['top-measured', 'top-beyond-jitter', 'unknown'] as const) test(`a top estimate on the resized delivery uses localized pixels: ${outcome}`, async t => {
  const w = await workflow(t, ['top-beyond-jitter', outcome], true, false, false, false, 'bird', false)
  w.f.service.config.wallpaper.backgroundResolution = backgroundResolutionSettingsSchema.parse({ enabled: true })
  w.f.service.config.wallpaper.maxEditsPerImage = 1
  const runId = await w.start(), item = w.state(runId).items[0]!
  const run = w.f.domain.require('run', runId), frozen = wallpaperSettingsSchema.parse(specOf(run).fixed.wallpaper)
  assert.equal(frozen.compositionPolicy?.version, 'category-aware-v2')
  assert.equal(frozen.processing?.detailReview, undefined)
  assert.equal(wallpaperPromptBundleSchema.parse(specOf(run).fixed.prompts).review.sourceMeasurement, 'source-visible-v1')
  assert.equal(item.status, outcome === 'top-measured' ? 'passed' : 'needs-review', JSON.stringify({ reason: item.reason, requests: w.reviewRequests, review: item.attempts.at(-1)?.review }) + w.diagnostics())
  assert.equal(w.generated.length, 1)
  assert.equal(w.reviewRequests.length, 2)
  assert.ok(w.reviewRequests[1]?.requestId.endsWith(':safety-crops'))
  assert.ok(w.reviewRequests[1]?.roles.includes('actual-wallpaper-detail-only'))
  assert.equal(item.attempts.at(-1)?.backgroundResolution, undefined)
  assert.deepEqual(w.outcomes, [])
})

test('minor background variation passes one necessary final review without corrective work', async t => {
  const w = await workflow(t, ['minor'], true), runId = await w.start()
  const run = w.f.domain.require('run', runId), item = w.state(runId).items[0]!, attempt = item.attempts.at(-1)!
  assert.equal(item.status, 'passed', JSON.stringify({ reason: item.reason, code: item.errorCode, step: item.failedStep, generations: w.generated.length, attempts: item.attempts.map(row => ({ checks: row.checks, generatedImageId: row.generatedImageId, outputId: row.outputId, generationFailure: row.generationFailure })) }) + w.diagnostics())
  assert.equal(w.generated.length, 1); assert.equal(w.reviews.length, 1); assert.equal(w.plans(), 1)
  assert.equal(item.edits, 1); assert.equal(item.attempts.length, 1)
  assert.deepEqual(w.outcomes, [])
  assert.equal(w.f.jobs.hooks.length, 1)
  assert.equal(attempt.preResolutionReview, undefined); assert.equal(attempt.backgroundResolution, undefined)
  const frozen = wallpaperSettingsSchema.parse(specOf(run).fixed.wallpaper)
  assert.equal(frozen.clarity?.enabled, false); assert.equal(frozen.backgroundResolution?.enabled, false)
  assert.ok(attempt.outputId)
  const final = w.f.domain.require('imageVersion', attempt.outputId), bytes = await w.f.files.read(final.blob)
  assert.deepEqual(final.geometry, { ...final.geometry, width: 1845, height: 3280 })
  assert.equal((await sharp(w.generated[0]!).metadata()).width, 936)
  const expected = await sharp(w.generated[0]!).resize(1845, 3280, { fit: 'fill' }).toColourspace('srgb').raw().toBuffer()
  assert.deepEqual(await sharp(bytes).raw().toBuffer(), expected, 'The delivered pixels come from the complete provider canvas without restored source pixels')
  assert.equal(attempt.sourceIntentProof, undefined)
  assert.ok(attempt.review && 'practicalReview' in attempt.review && attempt.review.practicalReview?.warnings.some(reason => reason.includes('Natural added leaves')))
})

test('undersized official pixels retain their native version and use ordinary resizing before independent review', async t => {
  const w = await workflow(t, ['pass'], true, false, false, false, 'bird', false)
  w.f.service.config.wallpaper.backgroundResolution = backgroundResolutionSettingsSchema.parse({ enabled: true })
  w.f.service.config.wallpaper.learningEnabled = false
  w.f.service.config.wallpaper.autoPromote = false
  const runId = await w.start(), item = w.state(runId).items[0]
  assert.ok(item)
  const attempt = item.attempts.at(-1)
  assert.ok(attempt)
  assert.equal(item.status, 'passed', JSON.stringify({ reason: item.reason, error: dataOf(w.f.domain.require('run', runId)).error, resolution: attempt.backgroundResolution, requests: w.reviewRequests }))
  assert.equal(w.generated.length, 1)
  assert.equal(specOf(w.f.domain.require('run', runId)).fixed.resolutionPolicy, 'resize-only-v1')
  assert.equal(attempt.preResolutionReview, undefined)
  assert.equal(attempt.backgroundResolution, undefined)
  assert.ok(attempt.generatedImageId && attempt.outputId)
  assert.equal(w.f.domain.require('imageVersion', attempt.generatedImageId).geometry.width, 936)
  assert.deepEqual(w.reviews, [attempt.outputId])
  assert.deepEqual(w.outcomes, [])
  await w.verifyResizedOutput(runId, 0)
})

test('batch recheck keeps the saved output and parent, even when the current quality review blocks it', async t => {
  const w = await workflow(t, ['pass', 'major'], true), runId = await w.start()
  const parent = w.f.domain.require('run', runId), parentDigest = contentDigest(parent)
  const before = w.state(runId).items[0]!
  assert.equal(before.status, 'passed')
  const next = receipt.parse(await w.f.action('wallpaper-continue', { runId, operationId: 'current-saved-batch-recheck', recheckAll: 'current' }))
  await w.f.jobs.drain()
  const after = w.state(next.runId).items[0]!
  assert.equal(after.attempts.at(-1)?.outputId, before.attempts.at(-1)?.outputId)
  assert.equal(after.edits, before.edits)
  assert.notEqual(after.status, 'passed')
  assert.equal(after.attempts.at(-1)?.review?.checks.background.result, 'violated')
  assert.equal(wallpaperPromptBundleSchema.parse(specOf(w.f.domain.require('run', next.runId)).fixed.prompts).review.sourceMeasurement, 'source-visible-v1')
  assert.equal(wallpaperStoredSourceReviewV4Schema.parse(after.attempts.at(-1)?.review).practicalReview?.sourceMeasurementStatus, 'calibrated')
  assert.equal(w.requests.length, 1)
  assert.equal(contentDigest(w.f.domain.require('run', runId)), parentDigest)
})

test('unresolved recheck returns to a safe saved output instead of the latest overflowing draft', async t => {
  const w = await workflow(t, ['pass', 'pass'], true)
  w.f.service.config.wallpaper.processing = legacyPlacement
  const runId = await w.start()
  const parent = w.f.domain.require('run', runId), item = w.state(runId).items[0]!
  const older = item.attempts[0]!
  assert.equal(item.status, 'passed')
  assert.ok(older.outputId && older.analysisId && older.analysisId !== older.outputId)
  w.f.service.config.wallpaper.processing = resolveWallpaperProcessing()
  const skip = receipt.parse(await w.f.action('wallpaper-continue', { runId, operationId: 'unresolved-recheck-approved', recheckAll: 'unresolved' }))
  await w.f.jobs.drain()
  assert.equal(w.state(skip.runId).items[0]?.status, 'passed')
  assert.equal(w.state(skip.runId).items[0]?.attempts.length, 1)
  assert.equal(w.reviews.length, 1)

  const seeded = w.state(skip.runId), target = seeded.items[0]!
  const review = wallpaperStoredSourceReviewV4Schema.parse(older.review)
  const reason = 'subject-overflow:Bird'
  const newer = { ...older, revision: older.revision + 1, outputId: older.analysisId, review: { ...review,
    actualLayout: { ...review.actualLayout, imageVersionId: older.analysisId, regions: review.actualLayout.regions.map(region => ({ ...region, rect: { ...region.rect, y: 0.1 } })) },
    checks: { ...review.checks, protection: { result: 'violated' as const, reason } }, layoutChecks: [reason],
    issues: [{ kind: 'layout' as const, check: 'protection' as const, code: 'other' as const, reason }],
  } }
  target.status = 'needs-review'; target.attempts.push(newer)
  const current = w.f.domain.require('run', skip.runId), saved = dataOf(current), aggregateId = 'run:' + skip.runId
  const manifest = w.f.repository.manifest(aggregateId); assert.ok(manifest)
  const recorded = runSchema.parse({ ...current, data: toJson({ ...saved, checkpoint: { ...saved.checkpoint, wallpaper: toJson(seeded) } }) })
  await w.f.repository.commit({ aggregateId, expectedRevision: manifest.revision, operationId: 'record-newer-overflowing-draft', request: { reason }, records: [recorded], state: { runId: skip.runId } })
  const preserved = contentDigest(w.f.domain.require('run', skip.runId))
  const next = receipt.parse(await w.f.action('wallpaper-continue', { runId: skip.runId, operationId: 'unresolved-recheck-history', recheckAll: 'unresolved' }))
  await w.f.jobs.drain()
  const after = w.state(next.runId).items[0]!
  assert.equal(after.status, 'passed')
  assert.equal(after.attempts.at(-1)?.revision, newer.revision + 1)
  assert.equal(after.attempts.at(-1)?.outputId, older.outputId)
  assert.equal(w.reviews.at(-1), older.outputId)
  assert.equal(w.requests.length, 1)
  assert.equal(contentDigest(w.f.domain.require('run', skip.runId)), preserved)
  assert.equal(contentDigest(w.f.domain.require('run', runId)), contentDigest(parent))
})

test('a transparent subscription canvas is archived and corrected before resizing and independent review', async t => {
  const w = await workflow(t, ['pass'], false, false, false, false, 'transparent-subscription', false)
  const runId = await w.start(), item = w.state(runId).items[0]!
  assert.equal(item.status, 'passed', JSON.stringify({ reason: item.reason, code: item.errorCode }) + w.diagnostics())
  assert.equal(w.requests.length, 2)
  assert.equal(w.reviews.length, 1)
  assert.equal(item.attempts.length, 2)
  const [incomplete, corrected] = item.attempts
  assert.ok(incomplete?.generatedImageId)
  assert.deepEqual(incomplete.checks, ['generated-canvas-transparent'])
  assert.equal(incomplete.backgroundResolution, undefined)
  assert.equal(incomplete.outputId, undefined)
  const archived = w.f.domain.require('imageVersion', incomplete.generatedImageId)
  assert.equal((await sharp(await w.f.files.read(archived.blob)).stats()).isOpaque, false)
  assert.ok(corrected?.generatedImageId && corrected.outputId)
  assert.equal(corrected.backgroundResolution, undefined)
  assert.equal(corrected.preResolutionReview, undefined)
  assert.equal(corrected.outputId, w.reviews[0])
  assert.deepEqual(w.outcomes, [])
  await w.verifyResizedOutput(runId, 1)
})

test('confirmed rectangular seams stop native candidates before delivery', async t => {
  const w = await workflow(t, ['seam', 'seam'], false, false, false, false, 'native-seam')
  const runId = await w.start(), item = w.state(runId).items[0]!
  assert.equal(item.status, 'needs-review', JSON.stringify({ reason: item.reason, code: item.errorCode, reviews: w.reviewRequests }) + w.diagnostics())
  assert.equal(w.requests.length, 2)
  assert.equal(w.reviews.length, 2)
  assert.ok(w.reviewRequests[0]?.nativeSeamScreen)
  await w.verifyPositionedInput(runId, 0)
  await w.verifyOriginalOnlyInput(runId, 1)
  assert.deepEqual([w.requests[1]?.references[0]?.width, w.requests[1]?.references[0]?.height], [1000, 1600])
  assert.ok(item.attempts.every(attempt => attempt.preResolutionReview && !attempt.backgroundResolution))
})

test('a continuous scene regenerated after a confirmed seam passes independent native and final review', async t => {
  const w = await workflow(t, ['seam', 'pass', 'pass'], false, false, false, false, 'native-seam')
  const runId = await w.start(), item = w.state(runId).items[0]!
  assert.equal(item.status, 'passed', JSON.stringify({ reason: item.reason, code: item.errorCode, reviews: w.reviewRequests }) + w.diagnostics())
  assert.equal(w.requests.length, 2)
  const [first, correction] = w.requests
  await w.verifyPositionedInput(runId, 0)
  await w.verifyOriginalOnlyInput(runId, 1)
  assert.notEqual(correction?.references[0]?.attachmentId, first?.references[0]?.attachmentId)
  assert.ok(first?.mask)
  assert.equal(correction?.mask, undefined)
  const [rejected, retry] = item.attempts; assert.ok(rejected && retry && item.originalId && correction)
  const failed = wallpaperStoredSourceReviewV4Schema.parse(rejected.review)
  assert.ok(failed.modelIssues.some(issue => issue.code === 'collage-seam'))
  assert.deepEqual(retry.plan.placement, rejected.plan.placement)
  const original = w.f.domain.require('imageVersion', item.originalId)
  const settings = wallpaperSettingsSchema.parse(specOf(w.f.domain.require('run', runId)).fixed.wallpaper)
  const expected = wallpaperGeometry(original.geometry, retry.plan, settings, settings.sourceIntentPolicy).regions.find(region => region.role === 'subject'); assert.ok(expected)
  assert.ok(correction.prompt.includes(`横向${(expected.left / settings.width * 100).toFixed(1)}%–${((expected.left + expected.width) / settings.width * 100).toFixed(1)}%`))
  assert.ok(correction.prompt.includes(`纵向${(expected.top / settings.height * 100).toFixed(1)}%–${((expected.top + expected.height) / settings.height * 100).toFixed(1)}%`))
  assert.match(correction.prompt, /不要保留原图外边界、矩形贴片、描边、拼接线、硬直过渡/)
  assert.deepEqual(item.attempts[1]?.generationInput?.references.map(reference => reference.role), ['original'])
  assert.equal(item.attempts[1]?.generationInput?.version, 'wallpaper-edit-input-v4')
  assert.ok(item.attempts[1]?.preResolutionReview)
  assert.equal(item.attempts[1]?.backgroundResolution, undefined)
  await w.verifyResizedOutput(runId, 1)
  assert.equal(item.attempts[1]?.postResolutionReview?.imageVersionId, item.attempts[1]?.outputId)
  assert.match(w.reviewRequests[2]?.requestId ?? '', /:final-review:/)
})

test('an unchanged original-only redraw retains its native measurements when final review estimates a different center', async t => {
  const w = await workflow(t, ['seam', 'pass', 'high-layout-estimate'], false, false, false, false, 'native-seam')
  const item = w.state(await w.start()).items[0]!
  assert.equal(item.status, 'passed', JSON.stringify({ reason: item.reason, code: item.errorCode, reviews: w.reviewRequests }) + w.diagnostics())
  assert.equal(w.requests.length, 2)
  const redraw = item.attempts[1]
  assert.ok(redraw?.postResolutionReview?.review)
  const result = wallpaperStoredSourceReviewV4Schema.parse(redraw.postResolutionReview.review)
  assert.deepEqual(result.layoutChecks, [])
  assert.deepEqual(result.actualLayout.regions, wallpaperStoredSourceReviewV4Schema.parse(redraw.review).actualLayout.regions)
  assert.equal(result.criticalDetail, undefined)
  assert.equal(w.reviews.length, 3)
  assert.equal(w.reviews.at(-1), redraw.outputId)
})

test('a duplicate found on the delivered frame still blocks approval after matching native measurements', async t => {
  const w = await workflow(t, ['seam', 'pass', 'major'], false, false, false, false, 'native-seam')
  const item = w.state(await w.start()).items[0]!
  assert.equal(item.status, 'needs-review', JSON.stringify({ reason: item.reason, code: item.errorCode, reviews: w.reviewRequests }) + w.diagnostics())
  const result = wallpaperStoredSourceReviewV4Schema.parse(item.attempts[1]?.postResolutionReview?.review)
  assert.equal(result.checks.protection.result, 'satisfied')
  assert.equal(result.checks.background.result, 'violated')
  assert.equal(w.requests.length, 2)
})

for (const recheckPolicy of ['unchanged', 'details-disabled', 'soft-guides'] as const) test(`a same-frame safety disagreement checks the actual delivered edge instead of accepting the earlier box: ${recheckPolicy}`, async t => {
  const w = await workflow(t, ['seam', 'pass', 'coarse-layout', 'coarse-layout', 'pass', 'coarse-layout'], false, false, false, false, 'native-seam')
  const runId = await w.start(), item = w.state(runId).items[0]!
  const redraw = item.attempts[1]!
  assert.equal(item.status, 'needs-review', JSON.stringify({ reason: item.reason, code: item.errorCode, reviews: w.reviewRequests }) + w.diagnostics())
  assert.equal(w.requests.length, 2)
  assert.equal(w.reviews.at(-1), redraw.outputId)
  assert.match(redraw.boundaryReview?.requestId ?? '', /:final-review:2:safety-crops$/)
  assert.ok(w.reviewRequests.at(-1)?.roles.includes('actual-wallpaper-detail-only'))
  assert.equal(redraw.postResolutionReview?.review?.checks.protection.result, 'violated')
  const startJob = w.f.jobs.start
  let pendingJob: Parameters<typeof startJob>[0] | undefined
  if (recheckPolicy !== 'unchanged') w.f.jobs.start = spec => { pendingJob = spec; return brandString<JobId>('frozen-current-recheck') }
  const next = receipt.parse(await w.f.action('wallpaper-continue', { runId, operationId: 'recheck-confirmed-edge', recheckAll: 'unresolved' }))
  if (recheckPolicy !== 'unchanged') {
    const current = w.f.domain.require('run', next.runId), spec = specOf(current)
    const policy = wallpaperSettingsSchema.parse(spec.fixed.wallpaper)
    policy.processing = wallpaperProcessingSchema.parse({ ...policy.processing, detailReview: 'disabled-v1' })
    if (recheckPolicy === 'soft-guides') policy.compositionPolicy = { version: 'category-aware-v2', generalFillRatio: 0.92 }
    const fixed = { ...spec.fixed, wallpaper: toJson(policy) }
    const record = runSchema.parse({ ...current, spec: toJson({ ...spec, fixed, specDigest: contentDigest({ kind: spec.kind, config: spec.config, input: spec.input, fixed }) }) })
    const aggregateId = 'run:' + current.id, manifest = w.f.repository.manifest(aggregateId); assert.ok(manifest)
    await w.f.repository.commit({ aggregateId, expectedRevision: manifest.revision, operationId: 'freeze-current-recheck-policy', request: { recheckPolicy }, records: [record], state: { runId: current.id } })
    w.f.jobs.start = startJob
    assert.ok(pendingJob)
    startJob(pendingJob)
  }
  await w.f.jobs.drain()
  const rechecked = w.state(next.runId).items[0]!, finalReview = wallpaperStoredSourceReviewV4Schema.parse(rechecked.attempts.at(-1)?.postResolutionReview?.review)
  assert.equal(rechecked.status, recheckPolicy === 'soft-guides' ? 'passed' : 'needs-review', JSON.stringify({ reason: rechecked.reason, review: finalReview, calls: w.reviewRequests }))
  assert.equal(rechecked.attempts.at(-1)?.outputId, redraw.outputId)
  assert.equal(wallpaperPromptBundleSchema.parse(specOf(w.f.domain.require('run', next.runId)).fixed.prompts).review.sourceMeasurement, 'source-visible-v1')
  assert.equal(finalReview.practicalReview?.sourceMeasurementStatus, 'calibrated')
  assert.equal(wallpaperStoredSourceReviewV4Schema.parse(redraw.postResolutionReview?.review).checks.protection.result, 'violated', 'The predecessor retains its actual local finding')
  if (recheckPolicy === 'unchanged') assert.match(w.reviewRequests.at(-1)?.requestId ?? '', /:final-review:3:safety-crops$/)
  else {
    assert.match(w.reviewRequests.at(-1)?.requestId ?? '', /:final-review:3$/)
    assert.deepEqual(w.outcomes, ['coarse-layout'])
    if (recheckPolicy === 'details-disabled') assert.equal(finalReview.checks.protection.result, 'unknown')
    else assert.equal(finalReview.checks.protection.result, 'satisfied', 'Ordinary side guide overflow is not a new hard constraint')
  }
  assert.equal(w.requests.length, 2)
})

test('a misplaced complete redraw under the saved crop policy is cropped from one canvas and that exact output is reviewed', async t => {
  const w = await workflow(t, ['seam', 'high-redraw-with-room', 'high-redraw-with-room', 'pass'], false, false, false, false, 'native-seam')
  w.f.service.config.wallpaper.processing = legacyPlacement
  const runId = await w.start(), item = w.state(runId).items[0]!
  const redraw = item.attempts[1]!
  assert.equal(item.status, 'passed', JSON.stringify({ reason: item.reason, code: item.errorCode, reviews: w.reviewRequests }) + w.diagnostics())
  assert.equal(w.requests.length, 2)
  const viewport = redraw.preResolutionReview?.placementCrop
  assert.ok(viewport)
  assert.equal(viewport.y, 0)
  assert.ok(viewport.height < 3280)
  const native = wallpaperStoredSourceReviewV4Schema.parse(redraw.review)
  assert.ok(native.layoutChecks.some(check => check.startsWith('subject-center-drift:')))
  assert.equal(redraw.postResolutionReview?.imageVersionId, redraw.outputId)
  assert.equal(w.reviews.at(-1), redraw.outputId)
  assert.equal(redraw.backgroundResolution, undefined)
  assert.ok(redraw.generatedImageId && redraw.outputId)
  const full = await w.f.files.read(w.f.domain.require('imageVersion', redraw.generatedImageId).blob)
  const actual = await w.f.files.read(w.f.domain.require('imageVersion', redraw.outputId).blob)
  assert.equal((await sharp(full).metadata()).width, 936)
  const nativeViewport = { left: Math.round(viewport.x * 936 / 1845), top: Math.round(viewport.y * 1664 / 3280),
    width: Math.round((viewport.x + viewport.width) * 936 / 1845) - Math.round(viewport.x * 936 / 1845),
    height: Math.round((viewport.y + viewport.height) * 1664 / 3280) - Math.round(viewport.y * 1664 / 3280) }
  const scripted = w.generated[1]; assert.ok(scripted)
  const expected = await sharp(scripted).extract(nativeViewport).resize(1845, 3280, { fit: 'fill' }).toColourspace('srgb').raw().toBuffer()
  assert.equal(createHash('sha256').update(await sharp(actual).raw().toBuffer()).digest('hex'), createHash('sha256').update(expected).digest('hex'))
  const report = wallpaperViewSchema.parse(await w.f.action('wallpaper-read', { sourceRunId: runId, runId }))
  assert.equal(report.state.items[0]?.status, 'passed')
  assert.equal(report.state.items[0]?.attempts.at(-1)?.outputId, redraw.outputId)
  const exported = z.object({ directory: z.string(), files: z.literal(1) }).parse(await w.f.action('direct-crop-export', { runId, title: 'Export the corrected image' }))
  const manifest = z.object({ files: z.array(z.object({ name: z.string(), imageVersionId: z.string() })) }).parse(JSON.parse(await readFile(join(exported.directory, 'manifest.json'), 'utf8')))
  assert.equal(manifest.files[0]?.imageVersionId, redraw.outputId)
  assert.equal(createHash('sha256').update(await readFile(join(exported.directory, manifest.files[0]!.name))).digest('hex'), createHash('sha256').update(actual).digest('hex'))
})

test('a cropped redraw with an independent final quality failure stays unqualified', async t => {
  const w = await workflow(t, ['seam', 'high-redraw-with-room', 'high-redraw-with-room', 'major'], false, false, false, false, 'native-seam')
  w.f.service.config.wallpaper.processing = legacyPlacement
  const item = w.state(await w.start()).items[0]!
  assert.equal(item.status, 'needs-review', JSON.stringify({ reason: item.reason, code: item.errorCode, reviews: w.reviewRequests }) + w.diagnostics())
  const redraw = item.attempts[1]!
  assert.ok(redraw.preResolutionReview?.placementCrop)
  assert.equal(w.reviews.at(-1), redraw.outputId)
  assert.equal(redraw.postResolutionReview?.review?.checks.background.result, 'violated')
  assert.equal(w.requests.length, 2)
})

test('an isolated cut at a positioned edge reaches native detail review even at delivery dimensions', async t => {
  const w = await workflow(t, ['seam', 'pass', 'pass'], false, false, false, false, 'isolated-seam')
  const runId = await w.start(), item = w.state(runId).items[0]!
  assert.equal(item.status, 'passed', JSON.stringify({ reason: item.reason, code: item.errorCode, reviews: w.reviewRequests }) + w.diagnostics())
  assert.ok(w.reviewRequests[0]?.nativeSeamScreen)
  assert.ok(w.reviewRequests[0]?.roles.includes('actual-wallpaper-detail-only'))
  await w.verifyPositionedInput(runId, 0)
  await w.verifyOriginalOnlyInput(runId, 1)
  assert.ok(item.attempts.every(attempt => attempt.preResolutionReview && !attempt.backgroundResolution))
  assert.equal(item.attempts[1]?.postResolutionReview?.imageVersionId, item.attempts[1]?.outputId)
})

test('a visually confirmed natural full-span edge stays accepted without another generation', async t => {
  const w = await workflow(t, ['pass', 'pass'], false, false, false, false, 'full-span-edge')
  const item = w.state(await w.start()).items[0]!
  assert.equal(item.status, 'passed', JSON.stringify({ reason: item.reason, code: item.errorCode, reviews: w.reviewRequests }) + w.diagnostics())
  assert.ok(w.reviewRequests[0]?.nativeSeamScreen)
  assert.ok(w.reviewRequests[0]?.roles.includes('actual-wallpaper-detail-only'))
  assert.equal(w.requests.length, 1)
  assert.equal(item.attempts[0]?.postResolutionReview?.imageVersionId, item.attempts[0]?.outputId)
})

test('wide abstract retries use the original texture and require native and final quality evidence', async t => {
  const w = await workflow(t, ['seam', 'pass', 'pass'], false, false, false, false, 'wide-abstract')
  const runId = await w.start(), [item] = w.state(runId).items
  assert.ok(item)
  assert.equal(item.status, 'passed', JSON.stringify({ reason: item.reason, code: item.errorCode, reviews: w.reviewRequests }) + w.diagnostics())
  assert.equal(w.requests.length, 2)
  assert.equal(w.reviews.length, 3)
  for (const request of w.requests) {
    assert.equal(request.references.length, 1)
    assert.deepEqual([request.references[0]?.width, request.references[0]?.height], [1672, 941])
    assert.equal(request.mask, undefined)
  }
  const [rejected, approved] = item.attempts
  assert.equal(rejected?.generationInput?.references[0]?.role, 'original')
  assert.ok(rejected?.preResolutionReview)
  assert.equal(rejected.review?.checks.background.result, 'violated')
  assert.equal(rejected.backgroundResolution, undefined)
  assert.equal(rejected.postResolutionReview, undefined)
  assert.equal(approved?.generationInput?.references[0]?.role, 'original')
  assert.ok(approved?.preResolutionReview)
  assert.equal(approved.backgroundResolution, undefined)
  await w.verifyResizedOutput(runId, 1)
  assert.equal(approved.postResolutionReview?.imageVersionId, approved.outputId)
  assert.match(w.reviewRequests[2]?.requestId ?? '', /:final-review:/)
})

test('a small estimated overhang inspects the same candidate edge without generating a new image', async t => {
  const w = await workflow(t, ['near-layout', 'pass'])
  const [item] = w.state(await w.start()).items
  assert.ok(item)
  assert.equal(item.status, 'passed', w.diagnostics())
  assert.equal(w.requests.length, 1)
  assert.equal(w.reviews.length, 2)
  assert.equal(w.reviews[0], w.reviews[1])
  assert.ok(w.reviewRequests[1]?.roles.includes('actual-wallpaper-detail-only'))
})

test('a newly reported edge after relative layout confirmation rechecks the same candidate before rework', async t => {
  const w = await workflow(t, ['relative-layout', 'near-right-layout', 'pass'], false, false, false, false, 'relative-then-edge')
  const item = w.state(await w.start()).items[0]!
  assert.equal(item.status, 'passed', JSON.stringify({ reason: item.reason, reviews: w.reviewRequests }) + w.diagnostics())
  assert.equal(w.requests.length, 1)
  assert.equal(item.attempts.length, 1)
  const { outputId, review } = item.attempts[0]!
  assert.deepEqual(w.reviews, [outputId, outputId, outputId])
  assert.match(w.reviewRequests[1]!.requestId, /:source-and-actual:layout-confirm$/)
  assert.equal(w.reviewRequests[1]!.roles.includes('actual-wallpaper-detail-only'), false)
  assert.match(w.reviewRequests[2]!.requestId, /:actual-edge:layout-confirm$/)
  assert.ok(w.reviewRequests[2]!.roles.includes('actual-wallpaper-detail-only'))
  assert.equal(review?.checks.protection.result, 'satisfied')
})

test('a newly reported edge that remains below 97 percent after local confirmation requires correction', async t => {
  const w = await workflow(t, ['relative-layout', 'near-right-layout', 'near-right-layout', 'pass', 'pass'], false, false, false, false, 'relative-then-edge')
  const item = w.state(await w.start()).items[0]!
  assert.equal(item.status, 'passed', JSON.stringify({ reason: item.reason, reviews: w.reviewRequests }) + w.diagnostics())
  const [first, second] = item.attempts
  assert.ok(first && second)
  assert.equal(w.requests.length, 2)
  assert.equal(item.edits, 2)
  assert.deepEqual(w.reviews, [first.outputId, first.outputId, first.outputId, second.outputId, second.outputId])
  assert.match(w.reviewRequests[2]!.requestId, /:actual-edge:layout-confirm$/)
  assert.match(w.reviewRequests[4]?.requestId ?? '', /:review:2:safety-crops$/)
  assert.deepEqual(wallpaperStoredSourceReviewV4Schema.parse(first.review).layoutChecks, ['subject-overflow:Drink'])
  assert.deepEqual(w.outcomes, [])
})

test('a newly reported edge that cannot be resolved keeps the same candidate for manual review', async t => {
  const w = await workflow(t, ['relative-layout', 'near-right-layout', 'unknown'], false, false, false, false, 'relative-then-edge')
  const item = w.state(await w.start()).items[0]!
  assert.equal(item.status, 'needs-review', JSON.stringify({ reason: item.reason, reviews: w.reviewRequests }) + w.diagnostics())
  assert.equal(w.requests.length, 1)
  assert.equal(item.attempts.length, 1)
  const { outputId, review } = item.attempts[0]!
  assert.deepEqual(w.reviews, [outputId, outputId, outputId])
  assert.match(w.reviewRequests[2]!.requestId, /:actual-edge:layout-confirm$/)
  assert.equal(review?.checks.protection.result, 'unknown')
})

test('an overextended source rectangle is measured on the same candidate without a fresh image', async t => {
  const w = await workflow(t, ['pass', 'pass'], false, false, false, false, 'wide-source-estimate')
  const item = w.state(await w.start()).items[0]!
  assert.equal(item.status, 'passed', w.diagnostics())
  assert.equal(w.requests.length, 1)
  assert.equal(w.reviews.length, 2)
  assert.equal(w.reviews[0], w.reviews[1])
  assert.match(w.reviewRequests[1]!.requestId, /:source-and-actual:layout-confirm$/)
  assert.deepEqual(item.attempts[0]!.plan.objectRoles?.[0]?.rect, { x: 0.1, y: 0.1, width: 0.8, height: 0.8 })
})

test('an unresolved source estimate holds the same candidate rather than authorizing another image', async t => {
  const w = await workflow(t, ['pass', 'pass'], false, false, false, false, 'unknown-source-estimate')
  const item = w.state(await w.start()).items[0]!
  assert.equal(item.status, 'needs-review', w.diagnostics())
  assert.equal(w.requests.length, 1)
  assert.equal(w.reviews.length, 2)
  assert.equal(w.reviews[0], w.reviews[1])
  const review = wallpaperStoredSourceReviewV4Schema.parse(item.attempts[0]!.review)
  assert.equal(review.checks.protection.result, 'unknown')
  assert.ok(review.practicalReview?.uncertainties.length)
})

test('a newly confirmed duplicate can authorize correction despite an unresolved source estimate', async t => {
  const w = await workflow(t, ['pass', 'major', 'pass', 'pass'], false, false, false, false, 'unknown-source-estimate')
  const item = w.state(await w.start()).items[0]!
  assert.equal(w.requests.length, 2, w.diagnostics())
  assert.equal(w.reviews[0], w.reviews[1])
  const first = wallpaperStoredSourceReviewV4Schema.parse(item.attempts[0]!.review)
  assert.ok(first.modelIssues.some(issue => issue.check === 'background'))
  assert.deepEqual(first.practicalReview?.uncertainties, [])
})

test('a historical original-only generation uses archived JPEG bytes when the normalized source is oversized', async t => {
  const w = await workflow(t, ['pass'], false, false, false, false, 'large-jpeg', true, 'historical-original-only'), runId = await w.start()
  const item = w.state(runId).items[0]!, attempt = item.attempts.at(-1)!
  const source = w.f.domain.require('imageVersion', item.originalId!), asset = w.f.domain.require('asset', source.assetId)
  assert.ok(asset.originalBlob); assert.ok(attempt.canvasId)
  assert.ok(source.blob.byteLength > w.attachmentLimit, 'The saved lossless PNG must reproduce the oversized attachment')
  assert.ok(w.source.byteLength < w.f.files.limits.maxFileBytes)
  assert.equal(item.status, 'passed', JSON.stringify({ stage: item.failedStep, code: item.errorCode, attemptedEdits: item.edits, dispatched: w.requests.length,
    inputBytes: w.source.byteLength, attachmentLimit: w.attachmentLimit, references: w.submittedImages.map(({ mediaType, bytes }) => ({ mediaType, bytes })) }))
  const canvas = w.f.domain.require('imageVersion', attempt.canvasId)
  const input = attempt.generationInput
  assert.ok(input?.version === 'wallpaper-edit-input-v4')
  assert.deepEqual([source.geometry.width, source.geometry.height], [3000, 6000])
  assert.deepEqual([canvas.geometry.width, canvas.geometry.height], [3000, 6000])
  assert.deepEqual(input.references.map(reference => reference.role), ['original'])
  assert.equal(attempt.maskId, undefined)
  assert.equal(w.requests[0]?.mask, undefined)
  assert.deepEqual(w.submittedImages.find(image => image.mediaType === 'image/jpeg'), { mediaType: 'image/jpeg', bytes: w.source.byteLength, digest: createHash('sha256').update(w.source).digest('hex') })
  assert.deepEqual(w.requests[0]?.references[0]?.originalDimensions, { width: 3000, height: 6000 })
  assert.equal(w.requests.length, 1); assert.equal(w.reviews.length, 1); assert.equal(item.edits, 1)
  await assert.rejects(w.f.files.importBytes(await w.f.files.read(source.blob)), /configured import limit/)
  assert.deepEqual(await w.f.files.read(asset.originalBlob), w.source, 'The archived original must remain unchanged')
  await w.verifyOriginalOnlyInput(runId, 0)
})

test('an oversized current positioned input preserves source pixels and the full subject mask before normalization', async t => {
  const w = await workflow(t, ['pass'], false, false, false, false, 'large-jpeg'), runId = await w.start()
  const item = w.state(runId).items[0]; assert.ok(item?.originalId)
  const original = w.f.domain.require('imageVersion', item.originalId), asset = w.f.domain.require('asset', original.assetId)
  assert.equal(item.status, 'passed', item.reason + w.diagnostics())
  assert.ok(original.blob.byteLength > w.attachmentLimit && asset.originalBlob)
  await w.verifyPositionedInput(runId, 0)
  assert.deepEqual(await w.f.files.read(asset.originalBlob), w.source)
  assert.equal(w.requests.length, 1); assert.equal(w.reviews.length, 1); assert.equal(item.edits, 1)
})

test('a rejected generation attachment leaves the saved plan and the full edit budget available', async t => {
  const w = await workflow(t, [], false, false, false, false, 'attachment-rejected'), runId = await w.start()
  const item = w.state(runId).items[0]!, attempt = item.attempts.at(-1)!
  assert.equal(item.status, 'technical-failed')
  assert.equal(item.failedStep, 'rendering'); assert.equal(item.errorCode, 'IMAGE_TOO_LARGE')
  assert.ok(item.originalId && attempt.canvasId)
  assert.equal(item.edits, 0); assert.equal(w.requests.length, 0)
  assert.equal(attempt.generationOperation, undefined); assert.equal(attempt.generation, undefined)
})

test('a confirmed automobile overflow corrects once using the positioned source and its appearance reference', async t => {
  const w = await workflow(t, ['car-outside', 'car-outside', 'pass', 'pass'], false, false, false, false, 'automobile'), runId = await w.start()
  const item = w.state(runId).items[0]!, [first, second] = item.attempts
  assert.ok(first && second)
  const failed = wallpaperStoredSourceReviewV4Schema.parse(first.review)
  assert.equal(item.status, 'passed', item.reason + w.diagnostics())
  assert.equal(w.requests.length, 2); assert.equal(w.plans(), 1); assert.equal(item.edits, 2)
  assert.notEqual(first.generation?.id, second.generation?.id)
  assert.deepEqual(second.plan, first.plan)
  const originalInput = first.generationInput, correctedInput = second.generationInput
  assert.ok(originalInput?.version === 'wallpaper-edit-input-v10' && correctedInput?.version === 'wallpaper-edit-input-v10')
  await w.verifyPositionedInput(runId, 0)
  await w.verifyPositionedInput(runId, 1)
  assert.deepEqual(correctedInput.references, originalInput.references)
  assert.ok(w.requests[0]?.mask)
  assert.deepEqual(w.requests[1]?.mask, w.requests[0]?.mask)
  for (const issue of failed.issues) assert.ok(w.requests[1]?.prompt.includes(issue.reason))
  assert.deepEqual(w.reviews, [first.outputId, first.outputId, second.outputId, second.outputId])
  assert.equal(failed.actualLayout.regions[0]!.safetyClass, 'automobile')
  assert.ok(failed.layoutChecks.some(check => check.startsWith('automobile-outside:')))
  assert.equal(item.attempts.length, 2)
  assert.equal(first.boundaryReview?.status, 'completed')
})

test('an automobile measurement corrected on the same pixels leaves the generation count at one', async t => {
  const w = await workflow(t, ['car-left-estimate', 'car-left-measured'], false, false, false, false, 'automobile'), runId = await w.start()
  const item = w.state(runId).items[0]!, attempt = item.attempts[0]!
  assert.equal(item.status, 'passed', item.reason + w.diagnostics())
  assert.equal(item.attempts.length, 1); assert.equal(item.edits, 1); assert.equal(w.requests.length, 1); assert.equal(w.plans(), 1)
  assert.equal(attempt.boundaryReview?.status, 'completed')
  assert.deepEqual(w.reviews, [attempt.outputId, attempt.outputId])
})

test('one major duplicate is corrected inside the same job with exactly two generations and final reviews', async t => {
  const w = await workflow(t, ['major', 'pass']), runId = await w.start()
  const item = w.state(runId).items[0]!
  assert.equal(item.status, 'passed', JSON.stringify({ reason: item.reason, code: item.errorCode, step: item.failedStep, reviewRequests: w.reviewRequests }) + w.diagnostics())
  assert.equal(w.generated.length, 2); assert.equal(w.reviews.length, 2); assert.equal(w.f.jobs.hooks.length, 1)
  assert.equal(item.edits, 2)
  const settings = wallpaperSettingsSchema.parse(specOf(w.f.domain.require('run', runId)).fixed.wallpaper)
  assert.equal(settings.maxEditsPerImage, 2); assert.equal(settings.maxReworks, 1)
  assert.equal(item.attempts.length, 2)
  await w.verifyPositionedInput(runId, 0)
  await w.verifyPositionedInput(runId, 1)
  assert.deepEqual(item.attempts[1]?.generationInput?.references, item.attempts[0]?.generationInput?.references)
  assert.deepEqual(w.requests[1]?.mask, w.requests[0]?.mask)
  const firstReview = item.attempts[0]?.review; assert.ok(firstReview)
  for (const issue of firstReview.issues) assert.ok(w.requests[1]?.prompt.includes(issue.reason))
  assert.ok(item.attempts[0]!.review?.issues.some(issue => issue.reason.includes('extra independent bird')))
  assert.ok(item.attempts.at(-1)!.outputId)
  assert.equal(w.f.domain.require('imageVersion', item.attempts.at(-1)!.outputId!).geometry.width, 1845)
})

test('a layout contradiction receives one guided coordinate confirmation without regenerating a healthy output', async t => {
  const w = await workflow(t, ['coarse-layout', 'pass']), runId = await w.start()
  const item = w.state(runId).items[0]!, attempt = item.attempts.at(-1)!
  assert.equal(item.status, 'passed', item.reason + w.diagnostics())
  assert.equal(w.generated.length, 1); assert.equal(w.reviews.length, 2); assert.equal(item.edits, 1)
  assert.equal(item.attempts.length, 1); assert.equal(w.f.jobs.hooks.length, 1)
  assert.equal(w.reviews[0], w.reviews[1], 'The confirmation examines the same saved output pixels')
  assert.equal(w.reviewRequests[0]!.requestId.endsWith(':layout-confirm'), false)
  assert.equal(w.reviewRequests[1]!.requestId.endsWith(':layout-confirm'), true)
  assert.ok(w.reviewRequests[1]!.roles.includes('wallpaper-layout-only'))
  assert.ok(attempt.boundaryReview)
  assert.equal(attempt.boundaryReview.status, 'completed')
  assert.equal(attempt.boundaryReview.requestId, w.reviewRequests[1]!.requestId)
  assert.ok(attempt.review && 'actualLayout' in attempt.review)
  assert.equal(attempt.review.checks.protection.result, 'satisfied')
  assert.equal(wallpaperStoredSourceReviewV4Schema.parse(attempt.review).practicalReview?.version, 'practical-v2')
})

test('unconfirmed focal detail keeps the generated pixels for review without another image request', async t => {
  const w = await workflow(t, ['unknown']), runId = await w.start()
  const item = w.state(runId).items[0]!
  assert.equal(item.status, 'needs-review', item.reason)
  assert.equal(w.generated.length, 1); assert.equal(w.reviews.length, 1); assert.equal(item.edits, 1)
  assert.equal(item.attempts.length, 1)
  assert.ok(item.attempts[0]!.outputId)
  assert.ok(item.attempts[0]!.review && 'practicalReview' in item.attempts[0]!.review && item.attempts[0]!.review.practicalReview?.uncertainties.length === 1)
})

test('a persistent major duplicate stops after the single permitted correction and retains both outputs', async t => {
  const w = await workflow(t, ['major', 'major']), runId = await w.start()
  const item = w.state(runId).items[0]!
  assert.equal(item.status, 'needs-review', item.reason)
  assert.equal(w.generated.length, 2); assert.equal(w.reviews.length, 2); assert.equal(item.edits, 2)
  assert.equal(item.attempts.length, 2)
  for (const attempt of item.attempts) assert.ok(attempt.outputId)
})

test('explicit practical current reevaluates a cancelled batch using its earliest complete output without regenerating or rewriting its parent', async t => {
  const w = await workflow(t, ['major', 'unknown']), parentId = await w.start()
  const original = w.state(parentId).items[0]!, first = original.attempts[0]!
  assert.equal(original.status, 'needs-review'); assert.equal(w.generated.length, 2)
  assert.ok(first.outputId); assert.notEqual(first.outputId, original.attempts.at(-1)!.outputId)
  await w.f.action('wallpaper-control', { runId: parentId, command: 'cancel' })
  await w.f.jobs.drain()
  const parent = w.f.domain.require('run', parentId), parentDigest = contentDigest(parent), parentState = w.state(parentId), parentCounts = structuredClone(dataOf(parent).counts)
  assert.equal(parent.status, 'cancelled')
  const firstImage = w.f.domain.require('imageVersion', first.outputId), firstBytes = Buffer.from(await w.f.files.read(firstImage.blob))
  w.outcomes.push('pass')
  const childId = receipt.parse(await w.f.action('wallpaper-continue', { runId: parentId, operationId: 'explicit-practical-current', practical: 'current' })).runId
  await w.f.jobs.drain()
  const child = w.state(childId).items[0]!, latest = child.attempts.at(-1)!
  assert.equal(child.status, 'passed', JSON.stringify({ reason: child.reason, code: child.errorCode, step: child.failedStep, reviews: w.reviews, latest: { checks: latest.checks, outputId: latest.outputId } }) + w.diagnostics())
  assert.equal(latest.outputId, first.outputId)
  assert.equal(w.reviews.at(-1), first.outputId)
  assert.equal(w.generated.length, 2, 'Reevaluation must never call startImageGeneration')
  assert.equal(child.edits, original.edits)
  assert.deepEqual(child.attempts.slice(0, original.attempts.length), parentState.items[0]!.attempts)
  assert.equal(contentDigest(w.f.domain.require('run', parentId)), parentDigest)
  assert.deepEqual(dataOf(w.f.domain.require('run', parentId)).counts, parentCounts)
  assert.deepEqual(await w.f.files.read(firstImage.blob), firstBytes)
})

test('current practical adoption reidentifies co-focal source subjects before reviewing the same saved output', async t => {
  const w = await workflow(t, ['pass'], false, true), parentId = await w.start()
  const parent = w.f.domain.require('run', parentId), digest = contentDigest(parent), first = w.state(parentId).items[0]!.attempts[0]!
  assert.equal(first.plan.mode, 'single'); assert.equal(w.plans(), 1)
  w.outcomes.push('pass')
  const childId = receipt.parse(await w.f.action('wallpaper-continue', { runId: parentId, operationId: 'current-co-focal-source', practical: 'current' })).runId
  await w.f.jobs.drain()
  const item = w.state(childId).items[0]!, latest = item.attempts.at(-1)!
  assert.equal(item.status, 'passed', item.reason + w.diagnostics())
  assert.equal(w.plans(), 2); assert.equal(w.generated.length, 1)
  assert.equal(latest.outputId, first.outputId); assert.equal(latest.plan.mode, 'group')
  assert.deepEqual(latest.plan.objectRoles?.filter(row => row.role === 'primary').map(row => row.entityId), ['bird', 'companion'])
  assert.ok(latest.review && 'actualLayout' in latest.review)
  const checked = wallpaperStoredSourceReviewV4Schema.parse(latest.review)
  assert.deepEqual(checked.actualLayout.regions.filter(row => row.role === 'subject' && row.scope === 'core').map(row => row.entityId), ['bird', 'companion'])
  assert.equal(wallpaperPromptBundleSchema.parse(specOf(w.f.domain.require('run', childId)).fixed.prompts).review.sourceMeasurement, 'source-visible-v1')
  assert.equal(checked.practicalReview?.sourceMeasurementStatus, 'calibrated')
  assert.deepEqual(checked.practicalReview?.sourceMeasurements?.measurements.map(row => row.entityId), ['bird', 'companion'])
  assert.equal(contentDigest(w.f.domain.require('run', parentId)), digest)
})

test('a compact response omitting a frozen primary retains the saved output as a format failure without another generation', async t => {
  const w = await workflow(t, ['pass'], false, true), parentId = await w.start()
  const parent = w.f.domain.require('run', parentId), parentDigest = contentDigest(parent), original = w.state(parentId).items[0]; assert.ok(original)
  const first = original.attempts[0]; assert.ok(first)
  assert.equal(original.status, 'passed'); assert.ok(first.outputId)
  const savedImage = w.f.domain.require('imageVersion', first.outputId), savedBytes = Buffer.from(await w.f.files.read(savedImage.blob))
  w.outcomes.push('missing-primary')
  const childId = receipt.parse(await w.f.action('wallpaper-continue', { runId: parentId, operationId: 'current-missing-primary-evidence', practical: 'current' })).runId
  await w.f.jobs.drain()
  const child = w.state(childId).items[0]; assert.ok(child)
  const latest = child.attempts.at(-1); assert.ok(latest)
  assert.equal(child.status, 'technical-failed', child.reason + w.diagnostics())
  assert.equal(child.failedStep, 'reviewing'); assert.equal(child.errorCode, 'vision-invalid-output')
  assert.equal(latest.outputId, first.outputId); assert.equal(w.reviews.at(-1), first.outputId)
  assert.equal(latest.review, undefined, 'A missing primary rectangle is not an invented image-quality verdict')
  assert.equal(w.generated.length, 1, 'Malformed review evidence cannot dispatch another paid image request')
  assert.equal(child.edits, original.edits); assert.equal(w.plans(), 2); assert.equal(w.reviews.length, 2)
  assert.deepEqual(child.attempts.slice(0, original.attempts.length), original.attempts)
  assert.equal(contentDigest(w.f.domain.require('run', parentId)), parentDigest)
  assert.deepEqual(await w.f.files.read(savedImage.blob), savedBytes)
})

test('practical current appends a receipt recovery attempt and preserves all saved history without paying for another image', async t => {
  const w = await workflow(t, ['pass'], false, false, true), parentId = await w.start()
  const original = w.state(parentId).items[0]; assert.ok(original)
  const savedAttempt = original.attempts.at(-1); assert.ok(savedAttempt)
  assert.equal(original.status, 'technical-failed', original.reason + w.diagnostics())
  assert.equal(original.failedStep, 'rendering'); assert.equal(original.errorCode, 'remote-timeout')
  assert.equal(savedAttempt.outputId, undefined); assert.equal(savedAttempt.generatedImageId, undefined)
  assert.ok(savedAttempt.generation); assert.ok(savedAttempt.generationOperation)
  assert.equal(w.tasks.get(savedAttempt.generation.id)?.state, 'succeeded', 'The paid provider result already exists before continuation')
  assert.equal(w.generated.length, 1); assert.equal(w.reviews.length, 0); assert.equal(original.edits, 1)
  const parent = w.f.domain.require('run', parentId), parentDigest = contentDigest(parent), parentCounts = structuredClone(dataOf(parent).counts)
  w.releaseReceipt()
  const childId = receipt.parse(await w.f.action('wallpaper-continue', { runId: parentId, operationId: 'current-saved-successful-receipt', practical: 'current' })).runId
  await w.f.jobs.drain()
  const child = w.state(childId).items[0]; assert.ok(child)
  const latest = child.attempts.at(-1); assert.ok(latest)
  assert.equal(child.status, 'passed', child.reason + w.diagnostics())
  assert.equal(child.attempts.length, original.attempts.length + 1)
  assert.deepEqual(child.attempts.slice(0, original.attempts.length), original.attempts, 'Recovery appends rather than modifying an inherited attempt')
  assert.equal(latest.revision, savedAttempt.revision + 1)
  assert.deepEqual(latest.generation, savedAttempt.generation); assert.equal(latest.generationOperation, savedAttempt.generationOperation)
  assert.deepEqual(latest.generationInput, savedAttempt.generationInput)
  assert.ok(latest.outputId); assert.equal(child.edits, original.edits)
  assert.equal(w.generated.length, 1, 'The successful saved receipt must not call startImageGeneration again')
  assert.equal(w.reviews.length, 1); assert.equal(w.plans(), 2)
  assert.equal(contentDigest(w.f.domain.require('run', parentId)), parentDigest)
  assert.deepEqual(dataOf(w.f.domain.require('run', parentId)).counts, parentCounts)
})

test('practical correction limits stop persistent defects even when a historical task retains five paid edits', async t => {
  const w = await workflow(t, ['major', 'major'], false, false, true), parentId = await w.start()
  const parent = w.f.domain.require('run', parentId), spec = specOf(parent)
  const historicalSettings = wallpaperSettingsSchema.parse({ ...wallpaperSettingsSchema.parse(spec.fixed.wallpaper), maxEditsPerImage: 5, maxReworks: 5 })
  const fixed = { ...spec.fixed, wallpaper: toJson(historicalSettings) }
  const recorded = runSchema.parse({ ...parent, spec: toJson({ ...spec, fixed, specDigest: contentDigest({ kind: spec.kind, config: spec.config, input: spec.input, fixed }) }) })
  const aggregateId = 'run:' + parentId, manifest = w.f.repository.manifest(aggregateId); assert.ok(manifest)
  await w.f.repository.commit({ aggregateId, expectedRevision: manifest.revision, operationId: 'record-historical-five-edit-budget', request: { maxEditsPerImage: 5, maxReworks: 5 }, records: [recorded], state: { runId: parentId } })
  w.releaseReceipt()
  const childId = receipt.parse(await w.f.action('wallpaper-continue', { runId: parentId, operationId: 'current-bounded-historical-edits', practical: 'current' })).runId
  await w.f.jobs.drain()
  const childRun = w.f.domain.require('run', childId), settings = wallpaperSettingsSchema.parse(specOf(childRun).fixed.wallpaper), child = w.state(childId).items[0]; assert.ok(child)
  assert.equal(settings.maxEditsPerImage, 5); assert.equal(settings.maxReworks, 5)
  assert.equal(settings.processing?.acceptance?.version, 'practical-v2')
  assert.ok(settings.processing?.acceptance?.version === 'practical-v2')
  assert.equal(settings.processing.acceptance.maximumAutomaticCorrections, 1)
  assert.equal(settings.decision?.enabled, false)
  assert.equal(child.status, 'needs-review', child.reason + w.diagnostics())
  assert.equal(w.generated.length, 2, 'The legacy fallback must not spend the third of five available edits')
  assert.equal(child.edits, 2); assert.equal(w.reviews.length, 2)
  assert.equal(w.outcomes.length, 0)
})

test('a receipt check observes the provider state and leaves a confirmed failure for an explicit new edit', async t => {
  const w = await workflow(t, ['pass'], false, false, true), runId = await w.start()
  const item = w.state(runId).items[0], saved = item?.attempts.at(-1)
  assert.ok(item && saved?.generation)
  const task = w.tasks.get(saved.generation.id)
  assert.ok(task)
  const read = async () => wallpaperViewSchema.parse(await w.f.action('wallpaper-read', { sourceRunId: runId, offset: 0, limit: 1 })).generationReceipts
  assert.deepEqual(await read(), { [task.id]: 'unavailable' })
  w.releaseReceipt()
  assert.deepEqual(await read(), { [task.id]: 'succeeded' })
  const retryImage = { imageVersionId: item.imageVersionId, revision: saved.revision, step: 'rendering' }
  const original = contentDigest(w.f.domain.require('run', runId))
  const priorRuns = w.f.repository.list('run').map(run => run.id)
  w.tasks.set(task.id, { ...task, state: 'outcome-unknown', images: [] })
  const checked = await w.f.action('wallpaper-continue', { runId, operationId: 'query-unknown-receipt', retryImage: { ...retryImage, receiptOnly: true } })
  assert.deepEqual(checked, { runId, receiptState: 'outcome-unknown' })
  assert.deepEqual(w.f.repository.list('run').map(run => run.id), priorRuns)
  assert.equal(w.requests.length, 1)
  w.tasks.set(task.id, { ...task, state: 'failed', images: [] })
  assert.deepEqual(await read(), { [task.id]: 'failed' })
  await assert.rejects(w.f.action('wallpaper-continue', { runId, operationId: 'query-terminal-receipt', retryImage: { ...retryImage, receiptOnly: true } }), { code: 'constraint-conflict' })
  assert.equal(w.generated.length, 1)
  assert.equal(contentDigest(w.f.domain.require('run', runId)), original)
  const next = receipt.parse(await w.f.action('wallpaper-continue', { runId, operationId: 'explicit-next-edit', retryImage }))
  await w.f.jobs.drain()
  assert.equal(w.state(next.runId).items[0]?.status, 'passed')
  assert.equal(w.generated.length, 2)
})

test('pausing a layout confirmation resumes the same saved output without replanning or regenerating it', { timeout: 60_000 }, async t => {
  const w = await workflow(t, ['coarse-layout', 'pass'])
  const confirmationArrived = w.holdNextConfirmation(), runId = await w.start(false)
  await confirmationArrived
  const pending = w.state(runId).items[0]; assert.ok(pending)
  const pendingAttempt = pending.attempts.at(-1); assert.ok(pendingAttempt?.outputId)
  assert.ok(pendingAttempt.boundaryReview)
  assert.equal(pendingAttempt.boundaryReview?.status, 'pending')
  const outputId = pendingAttempt.outputId, confirmationId = pendingAttempt.boundaryReview.requestId
  assert.equal(pendingAttempt.review?.checks.protection.result, 'violated', 'The interrupted confirmation retains its provisional geometry failure')
  await w.f.action('wallpaper-control', { runId, command: 'pause' })
  await w.f.jobs.drain()
  assert.equal(w.f.domain.require('run', runId).status, 'paused')
  assert.equal(w.generated.length, 1); assert.equal(w.plans(), 1)
  await w.f.action('wallpaper-control', { runId, command: 'resume' })
  await w.f.jobs.drain()
  const item = w.state(runId).items[0]; assert.ok(item)
  const latest = item.attempts.at(-1); assert.ok(latest)
  assert.equal(item.status, 'passed', item.reason + w.diagnostics())
  assert.equal(item.attempts.length, 1); assert.equal(latest.outputId, outputId)
  assert.equal(w.generated.length, 1, 'A provisional layout failure cannot dispatch another image')
  assert.equal(w.plans(), 1, 'A pending coordinate confirmation cannot start a new source plan')
  assert.equal(item.edits, 1); assert.equal(latest.boundaryReview?.status, 'completed')
  assert.equal(latest.boundaryReview?.requestId, confirmationId)
  assert.deepEqual(w.reviewRequests.filter(request => request.requestId.endsWith(':layout-confirm')).map(request => request.requestId), [confirmationId, confirmationId])
  assert.ok(w.reviews.every(reviewedId => reviewedId === outputId))
  assert.equal(w.outcomes.length, 0)
})

test('old geometry holds append a corrected plan without consuming the first image or its one real automatic correction', async t => {
  const w = await workflow(t, ['major', 'pass', 'pass', 'pass'], false, false, false, true), parentId = await w.start()
  const seeded = w.state(parentId), original = seeded.items[0]; assert.ok(original)
  assert.equal(original.status, 'needs-review'); assert.equal(w.plans(), 1)
  assert.equal(original.attempts.length, 0, 'An uncertain current observation stops before creating an actionable plan')
  assert.equal(w.generated.length, 0); assert.equal(w.reviews.length, 0); assert.equal(original.edits, 0)
  // Older tasks retained a complete co-primary plan even when its placement could not fit.
  const subjects = [
    { entityId: 'bird', name: 'Main bird', rect: { x: 0.25, y: 0.1, width: 0.35, height: 0.6 } },
    { entityId: 'companion', name: 'Companion bird', rect: { x: 0.1, y: 0.35, width: 0.25, height: 0.35 } },
    { entityId: 'jelly', name: 'Fruit jelly', rect: { x: 0.65, y: 0.65, width: 0.2, height: 0.2 } },
  ]
  const failed = wallpaperAttemptSchema.parse({ revision: 1, createdAt: '2026-10-01T00:00:00.000Z',
    plan: { version: 1, imageVersionId: original.originalId, mode: 'group', subject: 'Three co-primary source subjects',
      evidence: 'The saved historical source observation identified all three complete subjects.', priorities: [], anchors: [], truncations: [], uncertainties: [],
      objectRoles: subjects.map(subject => ({ ...subject, role: 'primary', safetyClass: 'general', evidence: 'A visible independent co-primary in the saved original.', sourceEdges: [] })),
      regions: subjects.map(subject => ({ ...subject, role: 'subject' })), placement: { scale: 1, left: 0, top: 2400 },
      reason: 'The frozen historical placement extends below the fixed safe area.',
    }, checks: ['subject-outside-safe:Fruit jelly'], needsOutpaint: true, compositionMode: 'generated-canvas-v1',
  })
  original.attempts = [failed, { ...structuredClone(failed), revision: failed.revision + 1, retryFrom: 'planning', retryTarget: 'planning' }]
  original.reason = 'rework-limit'
  const parent = w.f.domain.require('run', parentId), savedData = dataOf(parent)
  const recorded = runSchema.parse({ ...parent, data: toJson({ ...savedData, checkpoint: { ...savedData.checkpoint, wallpaper: toJson(seeded) } }) })
  const aggregateId = 'run:' + parentId, manifest = w.f.repository.manifest(aggregateId); assert.ok(manifest)
  await w.f.repository.commit({ aggregateId, expectedRevision: manifest.revision, operationId: 'record-legacy-three-subject-layout-hold', request: { failure: 'fixed-bottom-allowance', generatedImages: 0 }, records: [recorded], state: { runId: parentId } })
  const parentDigest = contentDigest(w.f.domain.require('run', parentId)), history = structuredClone(original.attempts)
  const childId = receipt.parse(await w.f.action('wallpaper-continue', { runId: parentId, operationId: 'recover-legacy-geometry-without-planning' })).runId
  await w.f.jobs.drain()
  const child = w.state(childId).items[0]; assert.ok(child)
  assert.equal(child.status, 'passed', child.reason + w.diagnostics())
  assert.deepEqual(child.attempts.slice(0, history.length), history)
  assert.equal(child.attempts.length, history.length + 2, 'Geometry recovery and one actual image correction append distinct attempts')
  const recovered = child.attempts[history.length]; assert.ok(recovered)
  assert.equal(recovered.retryFrom, 'planning'); assert.equal(recovered.retryTarget, 'rendering')
  assert.deepEqual(recovered.checks, []); assert.ok(recovered.outputId)
  assert.notDeepEqual(recovered.plan.placement, failed.plan.placement)
  assert.equal(w.plans(), 1, 'A deterministic placement recovery must not request another model plan')
  assert.equal(w.generated.length, 2); assert.equal(w.reviews.length, 4); assert.equal(child.edits, 2)
  assert.deepEqual(w.reviewRequests.map(request => request.requestId.endsWith(':safety-crops')), [false, true, false, true])
  const settings = wallpaperSettingsSchema.parse(specOf(w.f.domain.require('run', childId)).fixed.wallpaper)
  assert.equal(settings.maxReworks, 1, 'Historical planning attempts cannot exhaust the practical generation correction budget')
  assert.equal(contentDigest(w.f.domain.require('run', parentId)), parentDigest)
  assert.equal(w.outcomes.length, 0)
})

test('explicit review measures the selected saved preview at delivery size after a native rejection', { timeout: 60_000 }, async t => {
  const w = await workflow(t, ['seam', 'seam', 'major'], false, false, false, false, 'native-seam')
  const runId = await w.start(), item = w.state(runId).items[0]!
  const prior = item.attempts.at(-1), candidate = prior?.nativeReviewCandidate
  assert.ok(candidate && prior.outputId === candidate.previewId)
  const original = w.f.domain.require('imageVersion', candidate.previewId)
  assert.notEqual(original.blob.digest, candidate.nativeDigest)
  const edits = item.edits, generationCount = w.requests.length, reviewCount = w.reviews.length
  const next = receipt.parse(await w.f.action('wallpaper-continue', { runId, operationId: 'review-selected-preview-bytes', review: { outputId: candidate.previewId } }))
  await w.f.jobs.drain()
  const observed = w.reviews.slice(reviewCount).map(id => w.f.domain.require('imageVersion', id).blob.digest)
  assert.ok(observed.length && observed.every(digest => digest === original.blob.digest), JSON.stringify(observed))
  assert.equal(w.state(next.runId).items[0]?.edits, edits)
  assert.equal(w.requests.length, generationCount)
})
