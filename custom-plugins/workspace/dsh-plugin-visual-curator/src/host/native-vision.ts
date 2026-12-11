/** Native LLM dispatch owns no retries; the durable curator task remains the attempt owner. */
import { createHash } from 'node:crypto'
import sharp from 'sharp'
import { BlockAssembler, LlmError, type ReasoningEffortId } from '@deepseek-ai/dsh-llm'
import type { ContentBlock, GenerateOptions, LlmFailure, LlmRuntime, PreparedLlmCall, TokenUsage } from '@deepseek-ai/dsh-llm'
import type { AttachmentStore, ImageAttachmentRef, ImageMediaType, SaveImageAttachment } from '@deepseek-ai/dsh-attachment'
import { isAttachmentError } from '@deepseek-ai/dsh-attachment'
import { StructuredVisionProvider, sourcingReviewWire, unboundedLocalVisionOperation } from '../media/vision.ts'
import type { VisionBounds, VisionImage, VisionInput, VisionRequestDescriptor } from '../media/vision.ts'
import type { HttpClient } from '../media/network.ts'
import { MediaError, invalidInput } from '../media/errors.ts'
import { parseModelJson } from '../shared/model-json.ts'
import type { CuratorConfig } from './config.ts'
import { toJson } from './runtime.ts'
import { brandString } from '@deepseek-ai/dsh-brand'

/** Capabilities resolved by the profile, with no private HTTP model adapter. */
export interface NativeVisionDependencies {
  llm: Pick<LlmRuntime, 'prepareCall'> & Partial<Pick<LlmRuntime, 'resolveModelInfo'>>
  /** `imageLimits` is optional so lightweight doubles need only the storage calls. */
  attachments: Pick<AttachmentStore, 'saveImages' | 'readImage'> & Partial<Pick<AttachmentStore, 'imageLimits'>>
  media: HttpClient
}

function failed(failure: LlmFailure, output: string): MediaError {
  const truncatedStream = failure.code === 'PI_AI_ERROR'
    && /(?:stream|reply|response) ended (?:before|without)|terminated|premature close|other side closed|socket|connection|time(?:d)?\s*out/i.test(failure.message)
  const retryable = truncatedStream || failure.status === 429 || failure.status !== undefined && failure.status >= 500
    || ['RATE_LIMIT', 'TIMEOUT', 'LLM_STREAM_IDLE_TIMEOUT', 'TRANSPORT', 'SERVER', 'EMPTY_RESPONSE', 'NETWORK', 'NETWORK_ERROR', 'SERVER_ERROR', 'STREAM_ERROR', 'UNKNOWN'].includes(failure.code)
  return new MediaError('remote-request-failed', 'reviewing', retryable, 'The native model request failed.', 'Check the native model configuration or continue within the task retry budget.', { modelOutput: { rawText: output }, issues: [failure.code, ...(failure.status === undefined ? [] : [`status:${failure.status}`])] })
}

function mediaType(value: string | undefined): ImageMediaType {
  const mime = value?.split(';', 1)[0]?.trim().toLowerCase()
  if (mime === 'image/jpeg' || mime === 'image/png' || mime === 'image/webp' || mime === 'image/gif') return mime
  throw invalidInput('The image response has an unsupported media type.')
}

function waitForImagePreparation(previous: Promise<void>, signal: AbortSignal): Promise<void> {
  signal.throwIfAborted()
  return new Promise<void>((resolve, reject) => {
    const abort = () => { signal.removeEventListener('abort', abort); reject(signal.reason) }
    signal.addEventListener('abort', abort, { once: true })
    previous.then(() => { signal.removeEventListener('abort', abort); resolve() }, error => { signal.removeEventListener('abort', abort); reject(error) })
  })
}

/** Re-encode an oversized lossless original as JPEG at its exact pixel dimensions.
 * The attachment store refuses more bytes than its own limit, while sourcing review must keep the full frame rather than a downscaled view.
 * @param bytes Lossless source pixels that exceed the attachment byte limit.
 * @param maxBytes Attachment single-image byte limit.
 * @returns Full-resolution JPEG bytes that fit `maxBytes`.
 */
async function fullResolutionJpeg(bytes: Uint8Array, maxBytes: number): Promise<Uint8Array> {
  for (const quality of [95, 90, 85, 75]) {
    const encoded = await sharp(bytes, { limitInputPixels: false }).jpeg({ quality }).toBuffer()
    if (encoded.byteLength <= maxBytes) return encoded
  }
  throw invalidInput('The full-resolution original cannot fit the attachment byte limit even as JPEG.')
}

/** Uses the registered route and the same attachment normalization as ordinary AI conversations. */
export class NativeVisionProvider extends StructuredVisionProvider {
  private readonly provider: string
  private readonly useModelDefaults: boolean
  private readonly imageCache = new Map<string, { byteDigest: string; attachment: ImageAttachmentRef }>()
  private imagePreparation: Promise<void> = Promise.resolve()
  private readonly cacheLimit: number
  constructor(config: CuratorConfig, private readonly dependencies: NativeVisionDependencies) {
    super({ endpoint: '', model: config.vision.model, supportsMultiImage: config.vision.supportsMultipleImages,
      maxImages: config.limits.maxReferenceImages + 2, maxImageBytes: config.limits.maxReferenceBytes,
      maxRequestBytes: config.limits.maxVisionRequestBytes, maxOutputTokens: config.limits.maxVisionOutputTokens,
      temperature: config.limits.visionTemperature, ...(config.vision.reasoningEffort ? { reasoningEffort: config.vision.reasoningEffort } : {}),
      ...(config.vision.vendorVersion ? { declaredModelVersion: config.vision.vendorVersion } : {}) })
    if (!config.vision.provider) throw invalidInput('Select a registered native model provider.')
    this.provider = config.vision.provider
    this.useModelDefaults = config.vision.useModelDefaults === true
    this.cacheLimit = Math.max(config.limits.maxGalleryReferenceFiles, config.limits.maxLocalReferenceFiles)
  }

  override describeRequest(input: VisionInput, operation: VisionRequestDescriptor['operation'], schemaLocation?: VisionBounds['schemaLocation']): VisionRequestDescriptor {
    return { ...super.describeRequest(input, operation, schemaLocation), provider: this.provider, transport: 'native-llm', requestControls: input.requestControls ?? (this.useModelDefaults ? null : { maxTokens: this.config.maxOutputTokens, temperature: this.config.temperature }) }
  }

  /** Validate the current registered model before a job can reserve a paid request. */
  async preflight(signal?: AbortSignal): Promise<void> { await this.prepare(signal) }

  /** @param signal Registry lookup lifetime. @returns The greatest effort advertised for this exact registered route. */
  override async maximumReasoningEffort(signal: AbortSignal): Promise<string> {
    const resolve = this.dependencies.llm.resolveModelInfo
    if (!resolve) return await super.maximumReasoningEffort(signal)
    const info = await resolve.call(this.dependencies.llm, this.provider, this.config.model, signal)
    const effort = info.reasoning?.efforts.at(-1)?.id
    if (!effort) return await super.maximumReasoningEffort(signal)
    return effort
  }
  /** @param preferred Requested preview effort. @param signal Registry lookup lifetime. @returns Supported effort, or undefined for models without reasoning controls. */
  override async resolveReasoningEffort(preferred: string, signal?: AbortSignal): Promise<string | undefined> {
    const resolve = this.dependencies.llm.resolveModelInfo
    if (!resolve) return await super.resolveReasoningEffort(preferred, signal)
    const info = await resolve.call(this.dependencies.llm, this.provider, this.config.model, signal)
    const efforts = info.reasoning?.efforts ?? []
    return efforts.find(effort => effort.id === preferred)?.id ?? efforts[0]?.id
  }
  private async prepare(signal?: AbortSignal, reasoningEffort?: string, controls?: VisionInput['requestControls']): Promise<PreparedLlmCall> {
    const effort = reasoningEffort ?? this.config.reasoningEffort
    try {
      const prepared = await this.dependencies.llm.prepareCall({ provider: this.provider, model: this.config.model,
        ...(this.useModelDefaults ? {} : { temperature: this.config.temperature, maxTokens: this.config.maxOutputTokens }),
        ...(effort ? { reasoningEffort: brandString<ReasoningEffortId>(effort) } : {}), ...controls }, signal)
      if (!prepared.inputModalities?.includes('image')) throw new MediaError('capability-unavailable', 'vision-preflight', false, 'The native model route does not declare image input.', 'Select an image-capable model in the project model settings.')
      return prepared
    } catch (error) {
      if (signal?.aborted) throw new MediaError('cancelled', 'reviewing', false, 'Operation cancelled.', 'Resume explicitly when needed.')
      if (error instanceof LlmError) throw new MediaError('capability-unavailable', 'vision-preflight', false, 'The native model route or its request controls are unavailable.', 'Check provider, model and reasoning level in the project model settings.', { modelOutput: null, issues: [error.code] })
      throw error
    }
  }

  protected async invoke(input: VisionInput, operation: VisionRequestDescriptor['operation'], bounds: VisionBounds): Promise<unknown> {
    const descriptor = this.describeRequest(input, operation, bounds.schemaLocation), startedAt = Date.now()
    const signal = AbortSignal.any(bounds.signal ? [bounds.signal] : [])
    let firstOutputMs: number | undefined, firstReasoningMs: number | undefined, firstTextMs: number | undefined, usage: TokenUsage | undefined, terminal = false, streamStarted = false
    let preparationQueueMs = 0, prepareImagesMs = 0, modelStartedAt: number | undefined
    let responseText = ''
    const assembler = new BlockAssembler()
    const preparedImages = Promise.withResolvers<void>(), previousPreparation = this.imagePreparation
    this.imagePreparation = previousPreparation.then(() => preparedImages.promise)
    try {
      // Warm shared reference attachments once, then let model streams proceed concurrently.
      await waitForImagePreparation(previousPreparation, signal)
      preparationQueueMs = Date.now() - startedAt
      const prepared = await this.prepare(signal, input.reasoningEffort, input.requestControls)
      if (input.wallpaperPrompt?.version === 'wallpaper-generation-brief-v1' && prepared.config.reasoningEffort !== input.reasoningEffort) throw new MediaError('capability-unavailable', 'generation-brief', false, 'The requested prompt-preparation reasoning effort was not applied.', 'Check the selected reviewer route; authoring cannot silently reduce its requested reasoning level.')
      const inputs: SaveImageAttachment[] = [], sources: { imageVersionId: string; sourceDigest: string; byteDigest: string }[] = []
      const refsByIndex = new Map<number, ImageAttachmentRef>(), missing: { index: number; key: string }[] = []
      let totalBytes = 0, downloadedBytes = 0
      const unboundedLocal = unboundedLocalVisionOperation(operation)
      let reservation: Awaited<ReturnType<NonNullable<VisionBounds['reserveDownload']>>> | undefined
      for (const image of input.images) {
        signal.throwIfAborted()
        const key = `${image.imageVersionId}:${image.digest}`, cached = this.imageCache.get(key)
        if (cached) {
          const verified = await this.dependencies.attachments.readImage(cached.attachment, signal)
          totalBytes += verified.data.byteLength
          if (!unboundedLocal && totalBytes > this.config.maxImageBytes) throw invalidInput('The native image bundle exceeds the configured byte budget.')
          refsByIndex.set(sources.length, verified.ref)
          sources.push({ imageVersionId: image.imageVersionId, sourceDigest: image.digest, byteDigest: cached.byteDigest })
          continue
        }
        let bytes: Uint8Array, mime: ImageMediaType
        if (image.remoteSource) {
          // 整批共享一次持久化预留；后续传输未知时保留预留，不能提前释放额度。
          if (!reservation) reservation = await bounds.reserveDownload?.(this.config.maxImageBytes)
          const maxBytes = Math.min(this.config.maxImageBytes - totalBytes, reservation ? reservation.maxBytes - downloadedBytes : this.config.maxImageBytes)
          if (maxBytes <= 0) throw new MediaError('budget-exhausted', 'vision-images', false, 'The native image download budget is exhausted.', 'Adjust the image download budget before starting another task.')
          const response = await this.dependencies.media.request(image.remoteSource.url, { ...bounds, signal, method: 'GET', maxBytes })
          if (response.status < 200 || response.status >= 300) throw new MediaError('remote-request-failed', 'vision-images', response.status === 429 || response.status >= 500, 'An authorized image could not be loaded for the native model.', 'Check the image source and retry within the task budget.')
          bytes = response.bytes; mime = mediaType(response.headers['content-type'])
          downloadedBytes += bytes.byteLength
        } else { bytes = image.bytes; mime = mediaType(image.mime) }
        if (unboundedLocal && !image.remoteSource) {
          const attachmentLimit = this.dependencies.attachments.imageLimits?.maxImageBytes
          // Sourcing keeps the entire frame: only the encoding changes when the store's own limit is smaller than the lossless original.
          if (attachmentLimit !== undefined && bytes.byteLength > attachmentLimit) {
            bytes = await fullResolutionJpeg(bytes, attachmentLimit)
            mime = 'image/jpeg'
          }
        }
        totalBytes += bytes.byteLength
        if (!bytes.byteLength || !unboundedLocal && (totalBytes > this.config.maxImageBytes || Buffer.byteLength(descriptor.instructions + descriptor.inputText) + Math.ceil(totalBytes / 3) * 4 > this.config.maxRequestBytes)) throw invalidInput('The native image bundle exceeds the configured byte budget.')
        inputs.push({ data: bytes, mediaType: mime, name: image.imageVersionId })
        missing.push({ index: sources.length, key })
        sources.push({ imageVersionId: image.imageVersionId, sourceDigest: image.digest, byteDigest: createHash('sha256').update(bytes).digest('hex') })
      }
      await reservation?.settle(downloadedBytes)
      if (!unboundedLocal && Buffer.byteLength(descriptor.instructions + descriptor.inputText) + Math.ceil(totalBytes / 3) * 4 > this.config.maxRequestBytes) throw invalidInput('The native image bundle exceeds the configured request byte budget.')
      const admitted = inputs.length ? await this.dependencies.attachments.saveImages(inputs) : []
      for (let index = 0; index < missing.length; index++) {
        const target = missing[index]!, attachment = admitted[index]!
        refsByIndex.set(target.index, attachment)
        this.imageCache.delete(target.key); this.imageCache.set(target.key, { attachment, byteDigest: sources[target.index]!.byteDigest })
        while (this.imageCache.size > this.cacheLimit) this.imageCache.delete(this.imageCache.keys().next().value!)
      }
      const refs = [...refsByIndex].sort(([left], [right]) => left - right).map(([, attachment]) => attachment)
      signal.throwIfAborted()
      prepareImagesMs = Date.now() - startedAt - preparationQueueMs
      preparedImages.resolve()
      const refsByImage = new Map<VisionImage, ImageAttachmentRef>(input.images.map((image, index) => [image, refs[index]!]))
      const content: ContentBlock[] = operation === 'sourcing-review'
        ? sourcingReviewWire(input, this.describeOutputSchema(input, operation)).map<ContentBlock>(item => 'text' in item
          ? { type: 'text', text: item.text }
          : { type: 'image', attachment: refsByImage.get(item.image)! })
        : [{ type: 'text', text: descriptor.inputText }, ...input.images.flatMap<ContentBlock>((image, index) => [
          { type: 'text', text: JSON.stringify({ imageVersionId: image.imageVersionId, digest: image.digest, role: image.role }) },
          { type: 'image', attachment: refs[index]! },
        ])]
      const options: GenerateOptions = { ...prepared.config, system: descriptor.instructions, messages: [{ role: 'user', content }], signal }
      const base = { transport: 'native-llm', provider: this.provider, model: this.config.model, ...(prepared.context ? { context: prepared.context } : {}), request: { config: prepared.config, system: options.system, messages: options.messages }, images: sources.map((source, index) => ({ ...source, attachment: refs[index] })) }
      const metadata = () => toJson({ ...base, ...(usage ? { usage } : {}), timing: { startedAt: new Date(startedAt).toISOString(), elapsedMs: Date.now() - startedAt, preparationQueueMs, prepareImagesMs, ...(modelStartedAt === undefined ? {} : { modelElapsedMs: Date.now() - modelStartedAt }), firstOutputMs, firstReasoningMs, firstTextMs }, ...(terminal ? { finish: assembler.finish } : {}) })
      // 原生附件与实际参数先落盘，之后才允许发送模型请求。
      await bounds.onMetadata?.(metadata())
      let outputBytes = 0
      modelStartedAt = Date.now()
      streamStarted = true
      for await (const chunk of prepared.stream(options)) {
        if (chunk.type === 'reasoning-delta' || chunk.type === 'text-delta') {
          outputBytes += Buffer.byteLength(chunk.text)
          if (outputBytes > bounds.maxBytes) throw new MediaError('budget-exhausted', 'reviewing', false, 'The native response exceeds the configured byte limit.', 'Reduce the output size or adjust the response byte budget.')
        }
        if (chunk.type === 'finish') terminal = true
        assembler.push(chunk)
        if (chunk.type === 'reasoning-delta' || chunk.type === 'text-delta') {
          if (!chunk.text) continue
          const elapsed = Date.now() - startedAt
          firstOutputMs ??= elapsed
          if (chunk.type === 'reasoning-delta') { firstReasoningMs ??= elapsed; bounds.onOutput?.({ reasoning: chunk.text }) }
          else { responseText += chunk.text; firstTextMs ??= elapsed; bounds.onOutput?.({ content: chunk.text }) }
        } else if (chunk.type === 'usage') usage = chunk.usage
      }
      await bounds.onMetadata?.(metadata())
      signal.throwIfAborted()
      const text = assembler.blocks().filter(block => block.type === 'text').map(block => block.text).join('')
      const finish = assembler.finish
      if (!terminal) throw new MediaError('vision-invalid-output', 'reviewing', true, 'The native model stream ended without a completion result.', 'Continue using saved progress.', { modelOutput: { rawText: text }, issues: ['missing-native-finish'] })
      if (finish.kind === 'error' || finish.kind === 'aborted') throw failed(finish.failure, text)
      if (finish.kind === 'max-tokens') throw new MediaError('vision-output-truncated', 'reviewing', false, 'The vision response reached its output token limit.', 'Increase output tokens or reduce batch size.', { modelOutput: { rawText: text }, issues: ['max-tokens'] })
      if (finish.kind !== 'stop' || !text.trim()) throw new MediaError('vision-invalid-output', 'reviewing', true, 'The native model returned no complete JSON response.', 'Continue using saved progress.', { modelOutput: { rawText: text }, issues: [`finish:${finish.kind}`] })
      try { return parseModelJson(text) } catch (error) {
        // 保留原文供诊断，展示层不把无效 JSON 当成已提交的观察。
        if (error instanceof Error) throw new MediaError('vision-invalid-output', 'reviewing', true, 'The vision response is not valid JSON.', 'Continue using saved progress.', { modelOutput: { rawText: text }, issues: ['invalid-json'] })
        throw error
      }
    } catch (error) {
      if (bounds.signal?.aborted) throw new MediaError('cancelled', 'reviewing', false, 'Operation cancelled.', 'Resume explicitly when needed.')
      if (isAttachmentError(error)) {
        // 接纳采用按内容发布的原子写入；仅在进入模型流之前允许重试写入失败。
        const retryable = error.code === 'ATTACHMENT_WRITE_FAILED' && !streamStarted
        throw new MediaError(error.code, 'vision-images', retryable, 'An image attachment could not be prepared for analysis.', retryable ? 'Check attachment storage and continue within the saved task budget.' : 'Check image format, size and attachment integrity before starting an incremental analysis.', { modelOutput: null, issues: [error.code] })
      }
      if (!(error instanceof MediaError) && streamStarted) throw new MediaError('vision-response-processing-failed', 'reviewing', false, 'The native response could not be processed. Its available text and request metadata are retained.', 'Inspect the saved response diagnostics before retrying this image.', { modelOutput: { rawText: responseText }, issues: [error instanceof Error ? error.name : 'unknown-error'] })
      throw error
    } finally { preparedImages.resolve() }
  }
}
