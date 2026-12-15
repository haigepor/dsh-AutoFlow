import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { apply as applyXlsx } from '../workspace/dsh-plugin-xlsx-toolkit/index.js'
import { apply as applyPdf } from '../workspace/dsh-plugin-pdf-toolkit/index.js'
import { apply as applyDocx } from '../workspace/dsh-plugin-docx-toolkit/index.js'
import { extractImageBytes, resolveApiKey, resolveImageOutputPath } from '../workspace/dsh-plugin-image-gen/index.js'

const REPO_ROOT = fileURLToPath(new URL('../../', import.meta.url))

describe('AutoFlow marketplace plugin bundles', () => {
  it('ships valid manifests for every plugin listed in custom-plugins/marketplace/index.json', async () => {
    const index = JSON.parse(await readFile(resolve(REPO_ROOT, 'custom-plugins/marketplace/index.json'), 'utf8')) as {
      plugins: Array<{ name: string; repository: { directory: string }; versions: Array<{ version: string; source: { path: string } }> }>
    }
    for (const plugin of index.plugins) {
      const dir = resolve(REPO_ROOT, plugin.repository.directory)
      expect(existsSync(dir), `${plugin.name} directory exists`).toBe(true)
      const pkg = JSON.parse(await readFile(resolve(dir, 'package.json'), 'utf8')) as { name: string; version: string }
      expect(pkg.name).toBe(plugin.name)
      expect(plugin.versions[0]?.version).toBe(pkg.version)
      expect(plugin.versions[0]?.source.path).toBe(plugin.repository.directory)
    }
  })

  it.each([
    ['xlsx-toolkit', applyXlsx],
    ['pdf-toolkit', applyPdf],
    ['docx-toolkit', applyDocx],
  ] as const)('registers and loads bundled %s skill cleanly', async (skillName, apply) => {
    const providers: Array<{ list(opts?: unknown): Promise<{ complete: boolean; candidates: Array<{ name: string; description: string }> }>; get(candidate: unknown, opts?: unknown): Promise<{ content: string }> }> = []
    apply({
      skills: {
        registerProvider(factory: () => typeof providers[number]) {
          providers.push(factory())
          return () => {}
        },
      },
    })
    expect(providers).toHaveLength(1)
    const listed = await providers[0]!.list({})
    expect(listed.complete).toBe(true)
    expect(listed.candidates.map(c => c.name)).toEqual([skillName])
    const loaded = await providers[0]!.get(listed.candidates[0], {})
    expect(loaded.content.length).toBeGreaterThan(200)
    expect(loaded.content.length).toBeLessThan(8192)
  })

  it('guards workspace output paths and decodes base64 image payloads in dsh-plugin-image-gen', async () => {
    const root = resolve(REPO_ROOT, 'custom-plugins/marketplace')
    expect(resolveImageOutputPath(root, 'generated-images', 'out/poster.png').relativePath).toBe('out/poster.png')
    expect(() => resolveImageOutputPath(root, 'generated-images', '../escape.png')).toThrow()
    expect(() => resolveImageOutputPath(root, 'generated-images', '/abs/escape.png')).toThrow()

    expect(resolveApiKey('DSH_IMAGE_GEN_API_KEY', { DSH_IMAGE_GEN_API_KEY: 'sk-custom', OPENAI_API_KEY: 'sk-openai' })).toBe('sk-custom')
    expect(resolveApiKey('DSH_IMAGE_GEN_API_KEY', { OPENAI_API_KEY: 'sk-openai' })).toBe('sk-openai')
    expect(resolveApiKey('DSH_IMAGE_GEN_API_KEY', {})).toBeUndefined()

    const payload = await extractImageBytes(
      { b64_json: Buffer.from('fake-png-bytes').toString('base64'), revised_prompt: 'Clean diagram' },
      globalThis.fetch,
      new AbortController().signal,
    )
    expect(payload.bytes.toString('utf8')).toBe('fake-png-bytes')
    expect(payload.revisedPrompt).toBe('Clean diagram')
  })
})
