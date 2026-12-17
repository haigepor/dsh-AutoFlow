/** Deployment configuration has explicit, validated limits; credentials remain references. */
import Schema from '@deepseek-ai/schemastery'
import * as z from 'zod'
import { wallpaperPromptPreparationPolicySchema } from '../shared/wallpaper-generation-brief.ts'
import { serverQueueSettingsSchema } from '../shared/server-queue.ts'
import { applyWallpaperRecoveryLimits, wallpaperSettingsSchema, type WallpaperSettings } from '../shared/wallpaper.ts'
import { createHash } from 'node:crypto'
import { galleryAccountSchema, galleryAccountIdSchema } from '../shared/gallery.ts'
import { defaultPreviewConcurrency, galleryCacheDefaults, previewCacheDefaults } from '../shared/gallery-cache.ts'

const positive = z.number().int().positive()
export const limitsSchema = z.object({
  agentPlanTtlMs: positive.max(3_600_000).default(600_000),
  agentResultMaxBytes: z.number().int().min(4096).max(1_048_576).default(120_000),
  sourcingDefaultTargetPassedCount: positive.max(50).default(10),
  sourcingDefaultSearchMode: z.enum(['hybrid', 'keyword', 'visual']).default('hybrid'),
  sourcingHybridVisualRatio: z.number().min(0.1).max(0.9).default(0.65),
  sourcingVisualSeedLimit: positive.max(6).default(3),
  sourcingHistoryMaxEntries: positive.max(20_000).default(2000),
  sourcingDuplicateSkipPages: positive.max(20).default(5),
  sourcingCursorTtlMs: positive.max(7 * 24 * 60 * 60_000).default(24 * 60 * 60_000),
  sourcingCursorCacheMaxEntries: positive.max(256).default(32),
  sourcingMaxConcurrentRuns: positive.max(8).default(3),
  sourcingGlobalPreviewConcurrency: positive.max(16).default(6),
  sourcingPreviewConcurrency: positive.max(8).default(4),
  sourcingPreviewReasoningEffort: z.enum(['none', 'low', 'medium', 'high', 'max']).default('low'),
  sourcingReviewReferenceSamples: z.number().int().min(0).max(8).default(4),
  sourcingOutputRepairAttempts: z.number().int().min(0).max(3).default(1),
  sourcingExecutionMaxTextChars: positive.max(20_000_000).default(2_000_000),
  sourcingActivityPreviewChars: positive.max(1000).default(160),
  sourcingDefaultOrientation: z.enum(['any', 'portrait', 'landscape', 'squarish']).default('portrait'),
  maxVisionCalls: positive.default(100), maxSearchPages: positive.default(10), maxCandidates: positive.default(200),
  maxDownloadBytes: positive.default(500 * 1024 * 1024), maxCropCandidatesPerImage: positive.default(3),
  maxConcurrentRequests: positive.max(16).default(6), maxRetryAttempts: z.number().int().min(0).max(5).default(1),
  maxBatchSubagents: positive.max(10).default(10),
  maxGlobalSubagents: positive.max(32).default(8),
  subagentRateLimitBackoffMs: positive.max(60_000).default(2000),
  subagentMaxBackoffMs: positive.max(120_000).default(30_000),
  maxAnalysisImagesPerTask: positive.max(8).default(2),
  maxSearchPlanningRounds: positive.max(10).default(3),
  searchReviewCandidateMultiplier: positive.max(5).default(2),
  searchBoundaryScore: z.number().min(0).max(1).default(0.75), maxSearchBoundaryReviews: positive.default(10),
  searchMinSimilarity: z.number().min(0).max(1).default(0.55),
  searchMinCoreDimensionScore: z.number().min(0).max(1).default(0.35),
  searchContactSheetMaxCandidates: z.number().int().min(0).max(24).optional(),
  searchVisualSeedLimit: z.number().int().min(0).max(20).optional(),
  searchRelatedSeedMinSimilarity: z.number().min(0).max(1).optional(),
  searchRelatedPerSeedLimit: positive.max(20).optional(),
  maxConcurrentAnalyses: positive.max(16).default(5),
  retryDelayMs: z.number().int().min(0).max(60_000).default(1000),
  storageCommitRetryAttempts: z.number().int().min(0).max(10).optional(),
  storageCommitRetryDelayMs: z.number().int().min(0).max(10_000).optional(),
  maxProcessEvents: positive.max(2000).default(200), maxProcessTextChars: positive.max(200_000).default(12_000),
  processPollIntervalMs: positive.min(100).max(5000).default(500),
  idlePollIntervalMs: positive.min(500).max(300_000).optional(),
  imageCatalogFailureTtlMs: z.number().int().min(0).max(300_000).optional(),
  analysisCacheTtlMs: z.number().int().nonnegative().default(60_000),
  analysisTaskCacheMaxEntries: z.number().int().min(0).max(4096).default(128), analysisTaskCacheMaxBytes: z.number().int().min(0).max(32 * 1024 * 1024).default(1024 * 1024),
  batchCacheTtlMs: z.number().int().min(0).max(3_600_000).default(60_000), batchCacheMaxViews: z.number().int().min(0).max(64).default(8),
  datasetCacheTtlMs: z.number().int().min(0).max(3_600_000).default(60_000), datasetCacheMaxViews: z.number().int().min(0).max(64).default(8),
  datasetCacheMaxBytes: z.number().int().min(0).max(128 * 1024 * 1024).default(16 * 1024 * 1024),
  deadlineMs: positive.default(600_000), pollIntervalMs: positive.min(500).default(2000), pageSize: positive.max(100).default(20),
  nativeAdmission: z.strictObject({ totalMs: positive, stageMs: z.record(z.string().min(1), positive).optional() }).optional(),
  maxImportFiles: positive.default(30), maxImportBytes: positive.default(100 * 1024 * 1024),
  maxLocalReferenceFiles: positive.default(10_000),
  maxGalleryReferenceFiles: positive.default(10_000),
  maxPixels: positive.default(80_000_000), maxDimension: positive.default(20_000), previewMaxDimension: positive.default(1280),
  maxStorageBytes: positive.default(4 * 1024 * 1024 * 1024), requestTimeoutMs: positive.default(60_000),
  originalDownloadTimeoutMs: positive.max(900_000).optional(), originalDownloadIdleTimeoutMs: positive.max(300_000).optional(),
  sourcingDeadlineMs: positive.max(7_200_000).optional(),
  sourcingPromotionConcurrency: positive.max(8).optional(),
  sourcingOriginalDownloadAttempts: positive.max(5).optional(),
  sourcingOriginalDownloadRetryDelayMs: z.number().int().min(0).max(30_000).optional(),
  sourcingClarityCheckEnabled: z.boolean().optional(),
  sourcingClarityCropSize: positive.min(128).max(1024).optional(),
  sourcingClarityMinShortSide: positive.max(8000).optional(),
  sourcingMinSubjectSpanRatio: z.number().min(0).max(1).optional(),
  sourcingMinSubjectAreaRatio: z.number().min(0).max(1).optional(),
  maxRedirects: z.number().int().min(0).max(8).default(3), maxResponseBytes: positive.default(4 * 1024 * 1024),
  maxReferenceImages: positive.default(8), maxReferenceBytes: positive.default(20 * 1024 * 1024),
  maxVisionRequestBytes: positive.default(64 * 1024 * 1024), maxVisionOutputTokens: positive.default(4096),
  nativeVisionMaxTotalImageBytes: positive.max(32 * 1024 * 1024).default(4 * 1024 * 1024),
  nativeTransientRequestRetries: z.number().int().min(0).max(5).default(2),
  visionTemperature: z.number().min(0).max(2).default(0),
  sessionGrantTtlMs: positive.default(30 * 60_000),
  maxClientRequestBytes: positive.default(64 * 1024), maxExportPreviewChars: positive.default(2000),
  minStyleMatchRatio: z.number().gt(0).max(1).default(0.6),
  reviewSampleRate: z.number().min(0).max(1).default(0.1),
}).strict()
export type Limits = z.infer<typeof limitsSchema>
const galleryLoginSchema = z.strictObject({
  browser: z.enum(['auto', 'msedge', 'chrome']).default('auto'), executablePath: z.string().default(''),
  timeoutMs: positive.default(10 * 60_000), launchTimeoutMs: positive.default(30_000), pollIntervalMs: positive.default(1500),
  validationTimeoutMs: positive.default(20_000), maxValidationAttempts: positive.max(5).default(3), retryDelayMs: positive.default(1000),
})
export const sourceSettingsSchema = z.strictObject({
  provider: z.enum(['generic', 'unsplash']).default('generic'),
  unsplash: z.strictObject({
    accounts: z.array(galleryAccountSchema).default([]), defaultAccountId: galleryAccountIdSchema.nullable().default(null),
    curlBinary: z.string().min(1).default('curl'), connectTimeoutMs: positive.default(12_000), readRetryAttempts: z.number().int().min(0).max(5).default(1), readRetryDelayMs: positive.default(1000),
    mediaDnsResolvers: z.array(z.string().url()).max(8).default(['https://dns.google/resolve', 'https://cloudflare-dns.com/dns-query']),
    mediaConnectAttempts: positive.max(16).default(6), mediaConnectTimeoutMs: positive.default(2000), mediaDnsCacheEntries: positive.max(1000).default(64), mediaDnsCacheTtlMs: positive.default(60_000), mediaDnsFailureTtlMs: positive.default(60_000),
    searchOrderBy: z.enum(['relevant', 'editorial', 'latest']).optional(),
    previewTransport: z.enum(['host', 'redirect']).default('host'),
    previewConcurrency: positive.max(4).default(defaultPreviewConcurrency),
    previewCache: z.strictObject({ ttlMs: positive.default(previewCacheDefaults.ttlMs), maxEntries: positive.default(previewCacheDefaults.maxEntries), maxBytes: positive.default(previewCacheDefaults.maxBytes) }).default(() => ({ ...previewCacheDefaults })),
    identityCacheTtlMs: z.number().int().nonnegative().default(180_000),
    cache: z.strictObject({ ttlMs: positive.default(galleryCacheDefaults.ttlMs), maxPages: positive.default(galleryCacheDefaults.maxPages), maxBytes: positive.default(galleryCacheDefaults.maxBytes) }).default(() => ({ ...galleryCacheDefaults })),
    login: galleryLoginSchema.default(() => galleryLoginSchema.parse({})),
    userAgent: z.string().min(1).max(1024).regex(/^[^\r\n\0]+$/).default('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'),
  }).default(() => ({ accounts: [], defaultAccountId: null, curlBinary: 'curl', connectTimeoutMs: 12_000, readRetryAttempts: 1, readRetryDelayMs: 1000, mediaDnsResolvers: ['https://dns.google/resolve', 'https://cloudflare-dns.com/dns-query'], mediaConnectAttempts: 6, mediaConnectTimeoutMs: 2000, mediaDnsCacheEntries: 64, mediaDnsCacheTtlMs: 60_000, mediaDnsFailureTtlMs: 60_000, previewTransport: 'host' as const, previewConcurrency: defaultPreviewConcurrency, previewCache: { ...previewCacheDefaults }, identityCacheTtlMs: 180_000, cache: { ...galleryCacheDefaults }, login: galleryLoginSchema.parse({}), userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36' })),
  id: z.string().min(1).default('images'), endpoint: z.string().default(''), method: z.enum(['GET', 'POST']).default('GET'),
  credentialRef: z.string().regex(/^$|^[A-Za-z_][A-Za-z0-9_]*$/).default('VISUAL_CURATOR_SOURCE_KEY'),
  queryField: z.string().min(1).default('q'), cursorField: z.string().min(1).default('cursor'), pageSizeField: z.string().min(1).default('limit'),
  itemsPointer: z.string().default('/items'), idPointer: z.string().default('/id'), previewPointer: z.string().default('/previewUrl'),
  originalPointer: z.string().default('/originalUrl'), widthPointer: z.string().default('/width'), heightPointer: z.string().default('/height'),
  nextCursorPointer: z.string().default('/nextCursor'),
  allowedMediaOrigins: z.array(z.string().url()).default([]), lookupEndpoint: z.string().default(''),
})
export const visionSettingsSchema = z.strictObject({
  wallpaperPromptPreparation: wallpaperPromptPreparationPolicySchema.optional(),
  backend: z.enum(['native', 'compatible']).optional(),
  useModelDefaults: z.boolean().optional(),
  provider: z.string().trim().optional(),
  endpoint: z.string().default(''), model: z.string().default(''),
  credentialRef: z.string().regex(/^$|^[A-Za-z_][A-Za-z0-9_]*$/).default('VISUAL_CURATOR_VISION_KEY'),
  supportsMultipleImages: z.boolean().default(true), supportsJson: z.boolean().default(true),
  localOrigin: z.string().default(''), vendorVersion: z.string().nullable().default(null),
  reasoningEffort: z.enum(['none', 'low', 'medium', 'high', 'max']).nullable().optional(),
  supportsStreaming: z.boolean().optional(),
})
export const imageSourcesSchema = z.strictObject({ apiKeys: z.array(z.strictObject({ id: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/), label: z.string().trim().min(1).max(80), credentialRef: z.string().regex(/^[A-Za-z_][A-Za-z0-9_]*$/) })).max(20).default([]) })
const sourcingConfigSchema = z.strictObject({ unsplashAuthorized: z.boolean().default(false) })
export const settingsSchema = z.strictObject({ sourcing: sourcingConfigSchema.default(() => sourcingConfigSchema.parse({})), serverQueue: serverQueueSettingsSchema.optional(), source: sourceSettingsSchema.default(() => sourceSettingsSchema.parse({})), vision: visionSettingsSchema.default(() => visionSettingsSchema.parse({})), limits: limitsSchema.default(() => limitsSchema.parse({})), imageSources: imageSourcesSchema.default(() => imageSourcesSchema.parse({})), wallpaper: wallpaperSettingsSchema.default(() => wallpaperSettingsSchema.parse({})) })
export type CuratorConfig = z.infer<typeof settingsSchema>

/** Reads frozen run settings written before the search review fields were removed. */
export const savedRunSettingsSchema = z.object({ searchScreening: z.unknown().optional(), searchCropReadiness: z.unknown().optional() })
  .passthrough()
  .transform(({ searchScreening: _screening, searchCropReadiness: _readiness, ...current }) => current)
  .pipe(settingsSchema)

/** @param config Saved deployment budget. @param settings Frozen edit allowance. @param images Images admitted to this wallpaper run. @returns A review budget sized for the admitted inputs and their permitted retries. */
export function withWallpaperBatchVisionBudget(config: CuratorConfig, settings: Pick<WallpaperSettings, 'maxEditsPerImage' | 'sourceIntentPolicy'>, images: number): CuratorConfig {
  if (images < 2) return config
  // Allow source framing and local measurement before native and final reviews.
  const policy = settings.sourceIntentPolicy
  const outlineCalls = policy?.alignment === 'subject-fill-v1' && policy.outlineVerification === 'native-crops-v1' ? 4 : 0
  const requestsPerImage = 2 + outlineCalls + Number(policy?.alignment === 'subject-fill-v1' && policy.wholeSubjectSafety === 'extrema-v3') + 4 * Math.max(1, settings.maxEditsPerImage)
  const capacity = images * requestsPerImage * (1 + config.limits.maxRetryAttempts)
  const downloadCapacity = Math.ceil(images * config.limits.maxImportBytes * 1.5)
  return { ...config, limits: { ...config.limits, maxVisionCalls: Math.max(config.limits.maxVisionCalls, capacity), maxDownloadBytes: Math.max(config.limits.maxDownloadBytes, downloadCapacity) } }
}

/** Cordis validates the envelope; the owning parser validates nested deployment settings. */
export const Config = Schema.object({ sourcing: Schema.any(), serverQueue: Schema.any(), source: Schema.any(), vision: Schema.any().volatile(), limits: Schema.any(), searchScreening: Schema.any(), searchCropReadiness: Schema.any(), imageSources: Schema.any(), wallpaper: Schema.any(), compaction: Schema.any() })
/** @param input Saved deployment fields. @returns Complete validated settings. */
export function resolveConfig(input: unknown): CuratorConfig {
  const { searchScreening: _screening, searchCropReadiness: _readiness, compaction: _compaction, ...current } = z.object({ searchScreening: z.unknown().optional(), searchCropReadiness: z.unknown().optional(), compaction: z.unknown().optional() }).passthrough().parse(input)
  const config = settingsSchema.parse(current)
  if (new Set(config.imageSources.apiKeys.map(item => item.id)).size !== config.imageSources.apiKeys.length || new Set(config.imageSources.apiKeys.map(item => item.credentialRef)).size !== config.imageSources.apiKeys.length) throw new TypeError('Image API key profiles require distinct IDs and credential references.')
  if (config.imageSources.apiKeys.some(item => item.credentialRef === config.source.credentialRef || item.credentialRef === config.vision.credentialRef)) throw new TypeError('Image API credentials must not share gallery or vision references.')
  if (config.wallpaper.imageProvider === 'visual-curator-openai' && config.wallpaper.imageSourceId && !config.imageSources.apiKeys.some(item => item.id === config.wallpaper.imageSourceId)) throw new TypeError('The selected image API key profile is unavailable.')
  if (!config.vision.provider) delete config.vision.provider
  const accounts = config.source.unsplash.accounts
  if (accounts.some(account => account.id === 'public') || new Set(accounts.map(account => account.id)).size !== accounts.length || new Set(accounts.map(account => account.userId)).size !== accounts.length || new Set(accounts.map(account => account.credentialRef)).size !== accounts.length) throw new TypeError('Gallery accounts require distinct IDs, users and credential references; public is reserved.')
  if (config.source.unsplash.defaultAccountId && !accounts.some(account => account.id === config.source.unsplash.defaultAccountId)) throw new TypeError('The selected gallery search account is unavailable.')
  // 配置保存采用字段合并，null 显式清除旧级别并恢复服务默认。
  if (config.vision.reasoningEffort === null) delete config.vision.reasoningEffort
  for (const value of [config.source.endpoint, config.source.lookupEndpoint, config.vision.endpoint, ...config.source.unsplash.mediaDnsResolvers]) {
    if (!value) continue
    const url = new URL(value)
    if (url.username || url.password || url.search || url.hash) throw new TypeError('Endpoints must not contain inline authentication, query parameters or fragments; use credential references.')
  }
  if (config.source.unsplash.mediaDnsResolvers.some(endpoint => new URL(endpoint).protocol !== 'https:')) throw new TypeError('Image DNS endpoints require HTTPS.')
  if (config.vision.endpoint) {
    const endpoint = new URL(config.vision.endpoint), path = endpoint.pathname.replace(/\/+$/, '')
    // 只补全已知的兼容服务基础地址；自定义完整请求路径保持原样。
    if (!path || path.endsWith('/v1')) { endpoint.pathname = path ? `${path}/chat/completions` : '/v1/chat/completions'; config.vision.endpoint = endpoint.href }
  }
  for (const value of [...config.source.allowedMediaOrigins, ...(config.vision.localOrigin ? [config.vision.localOrigin] : [])]) {
    const url = new URL(value)
    if (url.origin !== value || url.username || url.password || url.search || url.hash) throw new TypeError('Allowed destinations must be exact origins without credentials, paths or queries.')
  }
  return config
}
/** New native deployments inherit model defaults; frozen legacy specs retain their original parameters.
 * @param input Current deployment settings, with null selecting the provider default.
 * @returns Validated settings for new tasks only.
 */
export function resolveCurrentConfig(input: unknown): CuratorConfig {
  const saved = resolveConfig(input), config = resolveConfig(input)
  config.wallpaper.maxTechnicalGenerationRetries = wallpaperSettingsSchema.shape.maxTechnicalGenerationRetries.unwrap().default(1).parse(saved.wallpaper.maxTechnicalGenerationRetries)
  config.limits.storageCommitRetryAttempts ??= 5
  config.limits.storageCommitRetryDelayMs ??= 250
  applyWallpaperRecoveryLimits(config.wallpaper)
  config.limits.idlePollIntervalMs ??= 30_000
  config.limits.imageCatalogFailureTtlMs ??= 30_000
  config.limits.originalDownloadTimeoutMs ??= 300_000
  config.limits.originalDownloadIdleTimeoutMs ??= 60_000
  config.limits.sourcingDeadlineMs ??= 1_800_000
  config.limits.sourcingPromotionConcurrency ??= 3
  config.limits.sourcingOriginalDownloadAttempts ??= 3
  config.limits.sourcingOriginalDownloadRetryDelayMs ??= 1_500
  config.limits.searchVisualSeedLimit ??= 4
  config.limits.searchRelatedSeedMinSimilarity ??= 0.7
  config.limits.searchRelatedPerSeedLimit ??= 8
  config.source.unsplash.searchOrderBy ??= 'relevant'
  config.vision.backend ??= 'native'
  if (config.vision.backend === 'native') config.vision.useModelDefaults ??= true
  if (config.vision.useModelDefaults !== true && saved.vision.reasoningEffort === undefined) config.vision.reasoningEffort = 'high'
  if (saved.vision.supportsStreaming === undefined) config.vision.supportsStreaming = true
  // 新补全字段重新按解析器顺序排列，持久化后再次读取不能改变 reviewer 摘要。
  return resolveConfig(config)
}
/** @param value JSON configuration. @returns Stable non-secret configuration revision. */
export function configRevision(value: unknown): string { return createHash('sha256').update(JSON.stringify(value)).digest('hex') }
