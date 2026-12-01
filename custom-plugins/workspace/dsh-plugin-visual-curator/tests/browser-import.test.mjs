/** Importing Host capabilities does not load browser automation before an operation uses it. */
import test from 'node:test'
import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import { resolveConfig } from '../src/host/config.ts'
import { sourceSegmentationPolicySchema, sourceSegmentationPromptsSchema } from '../src/shared/segmentation.ts'

test('login and local segmentation defer Playwright and reject cancellation before importing it', async () => {
  const requested = new Error('Isolated Playwright import requested')
  let imports = 0
  const hooks = registerHooks({ resolve(specifier, context, next) {
    if (specifier === 'playwright-core') { imports++; throw requested }
    return next(specifier, context)
  } })
  try {
    const { launchGalleryLogin } = await import('../src/host/gallery-login-browser.ts')
    const { segmentWallpaperSource } = await import('../src/media/mediapipe.ts')
    assert.equal(imports, 0)
    const config = resolveConfig({})
    const policy = sourceSegmentationPolicySchema.parse({ version: 'mediapipe-interactive-v1' })
    const prompts = sourceSegmentationPromptsSchema.parse([{ entityId: 'object', positive: [{ x: 0.5, y: 0.5 }], negative: [{ x: 0, y: 0 }] }])
    const cancelled = AbortSignal.abort(new Error('Isolated cancellation'))
    await assert.rejects(launchGalleryLogin(config, cancelled), /Isolated cancellation/)
    await assert.rejects(segmentWallpaperSource(new Uint8Array(), prompts, policy, cancelled), /Isolated cancellation/)
    assert.equal(imports, 0)
    await assert.rejects(launchGalleryLogin(config, new AbortController().signal), /Isolated Playwright import requested/)
    await assert.rejects(segmentWallpaperSource(new Uint8Array(), prompts, policy, new AbortController().signal), /Isolated Playwright import requested/)
    assert.ok(imports > 0)
  } finally { hooks.deregister() }
})
