/** Keyless integration fixture: production business workflows with explicit in-process HTTP responses. */
import { createHash } from 'node:crypto'
import { mkdtemp, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import sharp from 'sharp'
import { z } from 'zod'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { JobRegistry, JobId, JobHooks } from '@deepseek-ai/dsh-jobs'
import { CuratorDomain } from '../../src/domain/curator.ts'
import { DomainRepository, MemoryDomainAdapter } from '../../src/domain/repository.ts'
import { CuratorService, type CuratorHost, type CuratorServiceDependencies } from '../../src/host/service.ts'
import { resolveConfig, type Limits, type CuratorConfig } from '../../src/host/config.ts'
import { CompatibleVisionProvider, SourceHttpProvider, type AssetFiles, type HttpClient, type HttpRequest, type HttpResponse } from '../../src/media/index.ts'
import type { DomainActor, Json } from '../../src/shared/model.ts'
import type { Context } from '@deepseek-ai/cordis'
import type LlmRuntime from '@deepseek-ai/dsh-llm'

/** @param ctx Fixture owner. @param llm Runtime whose recoverable task methods are supplied by the fixture. @param provider Exact image route. @param models Advertised fixture models. @param sources Selectable fixture accounts; omission exposes no account selection. */
export function registerFixtureImageCatalog(ctx: Context, llm: LlmRuntime, provider: string, models: readonly string[], sources: readonly string[] = []): void {
  ctx.effect(() => llm.registerImageProvider(provider, {
    listModels: async () => models.map(id => ({ id, name: id })),
    listSources: async () => sources.map(id => ({ id, name: id, available: true })),
    generate: async () => { throw new Error('This fixture supplies recoverable image tasks instead of immediate generation') },
  }), 'Isolated image catalog')
}

export class FixtureJobs implements Pick<JobRegistry, 'start'> {
  readonly hooks: JobHooks[] = []
  start: JobRegistry['start'] = spec => {
    const id = brandString<JobId>(`fixture-job-${this.hooks.length}`)
    this.hooks.push(spec.run({ id, append: () => {}, updateProgress: () => {} }))
    return id
  }
  async drain(): Promise<void> { await Promise.all(this.hooks.map(hook => hook.done)) }
}
const envelope = z.object({ messages: z.array(z.object({ role: z.string(), content: z.union([z.string(), z.array(z.object({ type: z.string(), text: z.string().optional() }))]) })) })
const promptSchema = z.object({ outputSchema: z.object({ properties: z.record(z.string(), z.json()) }), input: z.object({ operation: z.string(), taskBrief: z.string(), stage: z.string().optional(), analysisOutput: z.literal('observations-only').optional(), images: z.array(z.object({ imageVersionId: z.string() })), rules: z.array(z.object({ ruleId: z.string(), dimension: z.string() })) }) })

/** Actual adapter input is parsed, so fixtures exercise messages, image bytes and strict output schemas. */
export class FixtureHttp implements HttpClient {
  readonly operations: string[] = []
  mode: 'pass' | 'reject-final' | 'bad-json' | 'foreign-summary-evidence' | 'incomplete-analysis' = 'pass'
  readonly summaryInputs: string[] = []
  image: Buffer = Buffer.alloc(0)
  async request(url: string, request: HttpRequest): Promise<HttpResponse> {
    request.signal?.throwIfAborted()
    if (url.startsWith('https://images.example.test')) return { status: 200, headers: { 'content-type': 'image/png' }, bytes: this.image }
    if (url.startsWith('https://source.example.test')) return { status: 200, headers: { 'content-type': 'application/json' }, bytes: Buffer.from(JSON.stringify({ items: [{ id: 'one', previewUrl: 'https://images.example.test/preview', originalUrl: 'https://images.example.test/original' }], nextCursor: null })) }
    const messages = envelope.parse(JSON.parse(Buffer.from(request.body ?? []).toString('utf8'))).messages
    const content = messages.find(message => message.role === 'user')?.content
    if (!Array.isArray(content)) throw new Error('Expected model image content')
    const descriptor = promptSchema.parse(JSON.parse(content[0]?.text ?? '{}')), prompt = descriptor.input
    this.operations.push(`${prompt.operation}:${prompt.stage ?? ''}`)
    const dimensions = ['color', 'lighting', 'texture', 'subject', 'composition', 'density', 'depth']
    let result: Json
    if (prompt.operation === 'analyze') result = { observations: prompt.images.map(image => ({ imageVersionId: image.imageVersionId, dimensions: [{ dimension: 'color', observation: 'A muted green palette is visible.', uncertain: false }] })), ...(prompt.analysisOutput === 'observations-only' ? {} : { suggestedRules: [{ statement: 'Use muted green colors.', dimension: 'color', strength: 'preferred', stage: 'source', supportImageVersionIds: prompt.images.map(image => image.imageVersionId), counterImageVersionIds: [], condition: '', exceptions: [] }] }) }
    else if (prompt.operation === 'plan-search') result = { queries: ['muted green landscape'], rationale: 'Use the saved palette and requested landscape subject.' }
    else if (prompt.operation === 'screen') result = { items: prompt.images.map(image => ({ imageVersionId: image.imageVersionId, decision: 'deep-review', reason: 'The thumbnail needs a full rule review.' })) }
    else if (prompt.operation === 'summarize') {
      this.summaryInputs.push(prompt.taskBrief)
      const samples = z.object({ samples: z.array(z.object({ imageVersionId: z.string(), role: z.string() })) }).parse(JSON.parse(prompt.taskBrief)).samples
      const evidence = this.mode === 'foreign-summary-evidence' ? ['unseen-image'] : samples.filter(sample => sample.role === 'positive').map(sample => sample.imageVersionId)
      result = { name: 'Muted green', summary: 'Soft lighting with muted greens.', matchingPrompt: 'Prefer muted green palettes and soft light; inspect actual candidate pixels.', searchHints: ['muted green landscape'], avoidTerms: ['neon'], dimensions: [{ dimension: 'color', description: 'Muted greens are shared across positive examples.', consistency: 'consistent', supportImageVersionIds: evidence, counterImageVersionIds: [] }], conflicts: [], suggestedRules: evidence.length ? [{ statement: 'Use muted green colors.', dimension: 'color', strength: 'preferred', stage: 'source', supportImageVersionIds: evidence, counterImageVersionIds: [], notApplicableImageVersionIds: [], condition: '', exceptions: [] }] : [], negativeReasons: samples.filter(sample => sample.role === 'negative').map(sample => ({ imageVersionId: sample.imageVersionId, dimension: 'composition', reason: 'The visible composition may explain the saved rejection; no human reason was supplied.', uncertain: true })), organization: { groups: [], selections: evidence.length ? [{ ruleIndex: 0, enabled: true, groupId: null, reason: 'Supported by positive references.' }] : [] } }
    }
    else if (prompt.operation === 'propose-crop') result = { feasibility: 'feasible', reason: 'Central subject fits the requested output.', candidates: [{ requestedRect: { x: 0.25, y: 0, width: 0.5, height: 1 }, reason: 'Retains the subject.', protectedContent: 'preserved' }] }
    else result = { ruleResults: prompt.rules.map(rule => ({ ruleId: rule.ruleId, status: this.mode === 'reject-final' && prompt.stage === 'final' ? 'violated' : 'satisfied', source: 'inferred', reason: 'Fixture result from supplied actual pixels.', evidenceImageVersionIds: [prompt.images[0]?.imageVersionId ?? 'missing'] })), cropPotential: 'crop-candidate', ...(descriptor.outputSchema.properties.cropPlan ? { cropPlan: null } : {}), preferenceScores: dimensions.map(dimension => ({ dimension, score: 0.8 })), taskRelevance: 'relevant', ...(descriptor.outputSchema.properties.subjectFocus ? { subjectFocus: prompt.rules.filter(rule => rule.dimension === 'subject').map(rule => ({ ruleId: rule.ruleId, requirement: 'dominant', observed: 'dominant', reason: 'The intended subject commands the candidate composition.', evidenceImageVersionIds: [prompt.images[0]?.imageVersionId ?? 'missing'] })) } : {}) }
    if (this.mode === 'incomplete-analysis' && prompt.operation === 'analyze') result = { observations: [], ...(prompt.analysisOutput === 'observations-only' ? {} : { suggestedRules: [] }) }
    return { status: 200, headers: { 'content-type': 'application/json' }, bytes: Buffer.from(JSON.stringify({ choices: [{ message: { content: this.mode === 'bad-json' ? 'invalid JSON' : JSON.stringify(result) }, finish_reason: 'stop' }] })) }
  }
}

/** @param directory Optional already-private dsh profile path for browser fixtures. @param limits Validated deployment limits for the scenario. @param selection Same-process external adapter fixtures. @param sourceSettings Source settings for account and provider cases. @returns Real service, inspectable records and safe teardown. */
export async function serviceFixture(directory?: string, limits: Partial<Limits> = {}, selection: Pick<CuratorServiceDependencies, 'inspectionSessions' | 'pickLocalPaths' | 'galleryApi' | 'galleryMedia' | 'launchGalleryLogin'> = {}, sourceSettings: Partial<CuratorConfig['source']> = {}) {
  // Windows 临时目录可能使用 8.3 别名；夹具与生产预检使用相同的真实路径。
  const root = directory ?? await realpath(await mkdtemp(join(tmpdir(), 'visual-service-')))
  const profileId = createHash('sha256').update(resolve(root)).digest('hex')
  const adapter = new MemoryDomainAdapter(), repository = new DomainRepository(profileId, adapter), jobs = new FixtureJobs(), http = new FixtureHttp()
  http.image = await sharp({ create: { width: 400, height: 200, channels: 3, background: '#536f53' } }).png().toBuffer()
  const referenceImage = await sharp({ create: { width: 400, height: 200, channels: 3, background: '#617b61' } }).png().toBuffer()
  const config = resolveConfig({ wallpaper: { processing: { acceptance: { version: 'strict-v1' }, sourcePreservation: false, reviewStages: 'native-and-final-v1' }, repairPolicy: { mode: 'preserve' } }, source: { endpoint: 'https://source.example.test/search', credentialRef: '', ...sourceSettings }, vision: { wallpaperPromptPreparation: { enabled: false }, backend: 'compatible', endpoint: 'https://vision.example.test/chat', model: 'fixture', credentialRef: '', vendorVersion: 'fixture-v1' }, limits: { maxRetryAttempts: 0, maxImportBytes: 1_000_000, maxReferenceBytes: 1_000_000, maxVisionCalls: 40, maxSearchPages: 4, maxCropCandidatesPerImage: 2, ...limits } })
  const provider = (config: CuratorConfig) => new CompatibleVisionProvider({ endpoint: config.vision.endpoint, model: config.vision.model, supportsMultiImage: true, maxImages: 10, maxImageBytes: 1_000_000, maxRequestBytes: 10_000_000, maxOutputTokens: 4000, temperature: 0, declaredModelVersion: config.vision.vendorVersion ?? 'fixture-v1' }, http)
  const source = new SourceHttpProvider({ endpoint: config.source.endpoint, method: 'GET', request: { query: 'q', cursor: 'cursor', pageSize: 'limit' }, response: { items: '/items', id: '/id', previewUrl: '/previewUrl', originalUrl: '/originalUrl', nextCursor: '/nextCursor' }, maxPageSize: 20 }, http)
  const host: CuratorHost = { profileContext: { dir: root }, jobs, sessions: { get: () => undefined }, credentials: { resolve: async () => undefined, set: async () => { throw new Error('Fixture credential writes require an explicit observer') } }, storageDomain: { open: async () => { throw new Error('Fixture uses an explicit memory domain') } }, configEditor: { entries: () => [], edit: async () => { throw new Error('Profile editing is unavailable in this isolated fixture') } } }
  let domain!: CuratorDomain
  let mediaFiles!: AssetFiles
  const providers = { source: async () => source, vision: async (config: CuratorConfig) => provider(config), media: () => http }
  const service = new CuratorService(host, config, { ...selection, openDomain: async files => { mediaFiles = files; domain = new CuratorDomain(profileId, repository); return domain }, providers })
  const actor: DomainActor = { kind: 'human', id: 'fixture-owner', profileId }
  const action = async (operation: string, args: Record<string, Json> = {}) => service.action({ operation, args }, actor, new AbortController().signal)
  return { root, profileId, service, jobs, http, providers, adapter, referenceImage, repository, actor, action, host, get domain() { return domain }, get files() { return mediaFiles }, cleanup: async () => { await service.dispose(); if (!directory) await rm(root, { recursive: true, force: true }) } }
}

/** Freeze portable CPU policies for recorded historical workflow regressions; production defaults remain the native general model.
 * @param fixture Isolated service whose saved historical scenarios use the original model and budgets.
 */
export function useHistoricalWallpaperCpu(fixture: { service: { config: CuratorConfig } }): void {
  const wallpaper = resolveConfig({ wallpaper: { clarity: { version: 'espcn-luma-v1' }, backgroundResolution: { version: 'espcn-background-v1' } } }).wallpaper
  fixture.service.config.wallpaper.clarity = wallpaper.clarity
  fixture.service.config.wallpaper.backgroundResolution = wallpaper.backgroundResolution
  fixture.service.config.wallpaper.repairPolicy = { version: 'subject-repair-v1', mode: 'preserve', maxRepeatedDefects: 2 }
}
