/**
 * Standalone image generation Host plugin exposing `generate_image` over OpenAI-compatible
 * `/images/generations` endpoints with workspace-contained file writes.
 */

import { mkdir, writeFile } from 'node:fs/promises'
import { dirname, isAbsolute, relative, resolve } from 'node:path'

export const name = 'image-gen'
export const inject = ['tools']

/**
 * Resolve plugin configuration with explicit defaults and bounds validation.
 * @param raw - untrusted cordis.yml config object.
 * @returns validated image generation settings.
 */
export function resolveConfig(raw = {}) {
  const input = raw && typeof raw === 'object' ? raw : {}
  const str = (value, fallback) => (typeof value === 'string' && value.trim() !== '' ? value.trim() : fallback)
  const timeoutMs = typeof input.timeoutMs === 'number' && Number.isInteger(input.timeoutMs) && input.timeoutMs >= 5_000
    ? input.timeoutMs
    : 90_000
  return {
    baseUrl: str(input.baseUrl, 'https://api.openai.com/v1'),
    apiKeyEnv: str(input.apiKeyEnv, 'DSH_IMAGE_GEN_API_KEY'),
    model: str(input.model, 'gpt-image-1'),
    defaultSize: str(input.defaultSize, '1024x1024'),
    outputDir: str(input.outputDir, 'generated-images'),
    timeoutMs,
  }
}

/**
 * Resolve and confine a target image path strictly beneath `workspaceRoot`.
 * @param workspaceRoot - active workspace root directory.
 * @param outputDir - default relative directory when `outputPath` is omitted.
 * @param outputPath - optional caller-supplied relative output path.
 * @returns absolute contained path and normalized relative workspace path.
 */
export function resolveImageOutputPath(workspaceRoot, outputDir, outputPath) {
  const root = resolve(workspaceRoot)
  const raw = typeof outputPath === 'string' && outputPath.trim() !== ''
    ? outputPath.trim()
    : `${outputDir}/image-${Date.now()}.png`
  if (isAbsolute(raw)) throw new RangeError('outputPath must be a workspace-relative path')
  const abs = resolve(root, raw)
  const rel = relative(root, abs)
  if (rel === '' || rel.startsWith('..') || isAbsolute(rel)) {
    throw new RangeError('outputPath must stay within the workspace directory')
  }
  return { absolutePath: abs, relativePath: rel.replaceAll('\\', '/') }
}

/**
 * Read the API key from the configured environment variable with `OPENAI_API_KEY` fallback.
 * @param apiKeyEnv - preferred env var name.
 * @param env - process environment map.
 * @returns non-empty API key or undefined.
 */
export function resolveApiKey(apiKeyEnv, env = process.env) {
  const primary = typeof apiKeyEnv === 'string' && apiKeyEnv.trim() !== '' ? env[apiKeyEnv.trim()] : undefined
  if (typeof primary === 'string' && primary.trim() !== '') return primary.trim()
  const fallback = env.OPENAI_API_KEY
  if (typeof fallback === 'string' && fallback.trim() !== '') return fallback.trim()
  return undefined
}

/**
 * Decode one OpenAI-compatible image generation payload (`b64_json` or `url`) into bytes.
 * @param item - first entry from `response.data`.
 * @param fetchImpl - HTTP fetch implementation.
 * @param signal - request abort signal.
 * @returns image buffer and optional revised prompt.
 */
export async function extractImageBytes(item, fetchImpl, signal) {
  if (!item || typeof item !== 'object') throw new Error('Image endpoint returned an empty data array')
  const revisedPrompt = typeof item.revised_prompt === 'string' ? item.revised_prompt : undefined
  if (typeof item.b64_json === 'string' && item.b64_json.trim() !== '') {
    return { bytes: Buffer.from(item.b64_json, 'base64'), revisedPrompt }
  }
  if (typeof item.url === 'string' && /^https?:\/\//i.test(item.url)) {
    const res = await fetchImpl(item.url, { signal })
    if (!res.ok) throw new Error(`Failed to download generated image (HTTP ${String(res.status)})`)
    return { bytes: Buffer.from(await res.arrayBuffer()), revisedPrompt }
  }
  throw new Error('Image endpoint response contained neither b64_json nor an HTTP(S) url')
}

/** Register the `generate_image` Host tool. */
export function apply(ctx, config) {
  const resolvedConfig = resolveConfig(config)

  ctx.tools.register({
    name: 'generate_image',
    description:
      'Generate an image from a text prompt using the configured OpenAI-compatible image endpoint ' +
      'and save it inside the workspace directory.',
    parameters: {
      prompt: {
        type: 'string',
        required: true,
        description: 'Detailed visual description of the image to generate.',
      },
      outputPath: {
        type: 'string',
        required: false,
        description: 'Optional workspace-relative path (e.g. assets/hero.png). Defaults to generated-images/image-<timestamp>.png.',
      },
      size: {
        type: 'string',
        required: false,
        description: 'Output dimensions such as 1024x1024, 1536x1024, or 1024x1536.',
      },
      model: {
        type: 'string',
        required: false,
        description: 'Optional model override; defaults to the plugin config model.',
      },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          path: { type: 'string', required: true },
          bytes: { type: 'number', required: true },
          model: { type: 'string', required: true },
          revisedPrompt: { type: 'string', required: false },
        },
      },
      render: (_args, value) => [{
        type: 'text',
        text: [
          `Generated image saved to ${value.path} (${String(value.bytes)} bytes, model: ${value.model}).`,
          ...(value.revisedPrompt ? [`Revised prompt: ${value.revisedPrompt}`] : []),
        ].join('\n'),
      }],
    },
    async execute(args, execCtx) {
      const prompt = typeof args.prompt === 'string' ? args.prompt.trim() : ''
      if (prompt === '') throw new RangeError('prompt must be a non-empty string')

      const apiKey = resolveApiKey(resolvedConfig.apiKeyEnv)
      if (apiKey === undefined) {
        throw new Error(
          `Image generation API key is not set. Configure environment variable ${resolvedConfig.apiKeyEnv} (or OPENAI_API_KEY).`,
        )
      }

      const workspaceRoot = ctx.get?.('workingDirectory')?.defaultDirectory || process.cwd()
      const target = resolveImageOutputPath(workspaceRoot, resolvedConfig.outputDir, args.outputPath)
      const model = typeof args.model === 'string' && args.model.trim() !== '' ? args.model.trim() : resolvedConfig.model
      const size = typeof args.size === 'string' && args.size.trim() !== '' ? args.size.trim() : resolvedConfig.defaultSize
      const endpoint = `${resolvedConfig.baseUrl.replace(/\/+$/, '')}/images/generations`

      const controller = new AbortController()
      const onParentAbort = () => { controller.abort() }
      execCtx?.signal?.addEventListener?.('abort', onParentAbort, { once: true })
      const timer = setTimeout(() => { controller.abort() }, resolvedConfig.timeoutMs)
      try {
        const response = await fetch(endpoint, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            authorization: `Bearer ${apiKey}`,
          },
          body: JSON.stringify({ model, prompt, size, n: 1 }),
          signal: controller.signal,
        })
        const json = await response.json().catch(() => null)
        if (!response.ok) {
          const detail = json?.error?.message || `HTTP ${String(response.status)}`
          throw new Error(`Image generation request failed: ${detail}`)
        }
        const first = Array.isArray(json?.data) ? json.data[0] : undefined
        const { bytes, revisedPrompt } = await extractImageBytes(first, fetch, controller.signal)
        await mkdir(dirname(target.absolutePath), { recursive: true })
        await writeFile(target.absolutePath, bytes)
        return {
          path: target.relativePath,
          bytes: bytes.length,
          model,
          ...(revisedPrompt ? { revisedPrompt } : {}),
        }
      } finally {
        clearTimeout(timer)
        execCtx?.signal?.removeEventListener?.('abort', onParentAbort)
      }
    },
    presentCall: args => ({
      card: 'generic',
      title: 'Generate image',
      kind: 'other',
      rawInput: args.prompt,
    }),
  })
}
