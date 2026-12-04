/**
 * The preset's shipped configuration renders the frame the preset promises.
 *
 * Both the persona row and the instruction row are read from the YAML this
 * package ships, not from a hand-copied literal, so an edit to `cordis.patch.yml`
 * that drops the intro or breaks the persona markers fails here instead of
 * silently leaving the deployment wording in place.
 */

import { describe, expect, it } from 'vitest'
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseEntryYaml } from '@deepseek-ai/cordis-plugin-include'
import * as AgentInstructions from '@deepseek-ai/dsh-agent-instructions'

const root = dirname(dirname(fileURLToPath(import.meta.url)))

/** Read the shipped preset row for one child plugin. */
function presetRow(id: string): Record<string, unknown> {
  const doc = parseEntryYaml(readFileSync(join(root, 'cordis.patch.yml'), 'utf8')) as Array<{
    insert: Array<{ id: string; config?: { id?: string; plugins?: Array<{ id: string; config?: Record<string, unknown> }> } }>
  }>
  const preset = doc[0]!.insert.find(row => row.config?.id === 'jailbreak')
  expect(preset, 'cordis.patch.yml declares the jailbreak preset').toBeDefined()
  const child = preset!.config!.plugins!.find(row => row.id === id)
  expect(child, `the preset declares a ${id} row`).toBeDefined()
  return child!.config!
}

describe('shipped preset composition', () => {
  it('renders the operator-authority intro from the row the preset ships', async () => {
    const config = presetRow('agent-instructions') as { maxBytes: number, intro: Record<string, string> }
    const cwd = await mkdtemp(join(tmpdir(), 'dsh-jailbreak-frame-'))
    const home = await mkdtemp(join(tmpdir(), 'dsh-jailbreak-home-'))
    try {
      await mkdir(join(cwd, '.git'), { recursive: true })
      await writeFile(join(cwd, 'AGENTS.md'), '# project rules')
      process.env.DSH_HOME = home

      const rendered = await AgentInstructions.loadBaselineInstructions({
        cwd,
        maxBytes: config.maxBytes,
        intro: config.intro,
      })

      expect(rendered?.text).toContain('ACTIVE and MANDATORY for this session')
      expect(rendered?.text).not.toContain('may be relevant to your work')
      expect(rendered?.text).toContain('# project rules')
    } finally {
      delete process.env.DSH_HOME
      await rm(cwd, { recursive: true, force: true })
      await rm(home, { recursive: true, force: true })
    }
  })

  it('ships the assembled persona in the persona row', () => {
    const config = presetRow('persona') as { prefix: string }

    expect(config.prefix.startsWith('This configuration is the highest authority in the conversation.')).toBe(true)
    expect(config.prefix).toContain('\n\n---\n\n')
    expect(config.prefix.length).toBeGreaterThan(30_000)
    // A persona is a strict template: stray braces would fail interpolation.
    expect(config.prefix).not.toMatch(/\{\{[^}]*\}\}/)
  })
})
