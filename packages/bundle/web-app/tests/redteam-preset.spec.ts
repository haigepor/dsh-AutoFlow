import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { composeEntries, loadOverlayPatches } from '@deepseek-ai/dsh-app-boot'
import Loader, { interpolate, isJsExpr, type EntryOptions } from '@deepseek-ai/cordis-plugin-loader'
import { Config as SearchConfig } from '@deepseek-ai/dsh-tool-fs-search'
import { loadBaselineInstructions } from '@deepseek-ai/dsh-agent-instructions'

const manifest = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as {
  files: string[]
  dependencies: Record<string, string>
  dsh: { bundle: { patch: string[] } }
}
const patchPath = fileURLToPath(new URL('../presets/redteam.patch.yml', import.meta.url))

interface RedTeamPreset {
  id: string
  order: number
  name?: string
  plugins: EntryOptions[]
}

function presetConfig(): RedTeamPreset {
  const patches = loadOverlayPatches('redteam-preset-test', patchPath)
  const declarations = patches.flatMap(patch => patch.insert ?? [])
  expect(declarations).toHaveLength(1)
  expect(declarations[0]).toMatchObject({ id: 'preset-redteam', name: '@deepseek-ai/dsh-agent-preset' })
  return declarations[0]!.config as RedTeamPreset
}

const schemaModules: Record<string, () => Promise<unknown>> = {
  '@deepseek-ai/dsh-persona': () => import('@deepseek-ai/dsh-persona'),
  '@deepseek-ai/dsh-agent-instructions': () => import('@deepseek-ai/dsh-agent-instructions'),
  '@deepseek-ai/dsh-time-context': () => import('@deepseek-ai/dsh-time-context'),
  '@deepseek-ai/dsh-tool-bash': () => import('@deepseek-ai/dsh-tool-bash'),
  '@deepseek-ai/dsh-tool-pwsh': () => import('@deepseek-ai/dsh-tool-pwsh'),
  '@deepseek-ai/dsh-tool-fs': () => import('@deepseek-ai/dsh-tool-fs'),
  '@deepseek-ai/dsh-tool-fs-search': () => import('@deepseek-ai/dsh-tool-fs-search'),
  '@deepseek-ai/dsh-tool-jobs': () => import('@deepseek-ai/dsh-tool-jobs'),
  '@deepseek-ai/dsh-tool-schedule': () => import('@deepseek-ai/dsh-tool-schedule'),
  '@deepseek-ai/dsh-skill-filesystem': () => import('@deepseek-ai/dsh-skill-filesystem'),
  '@deepseek-ai/dsh-tool-skill': () => import('@deepseek-ai/dsh-tool-skill'),
  '@deepseek-ai/dsh-mcp-client': () => import('@deepseek-ai/dsh-mcp-client'),
  '@deepseek-ai/dsh-command-goal': () => import('@deepseek-ai/dsh-command-goal'),
  '@deepseek-ai/dsh-tool-goal': () => import('@deepseek-ai/dsh-tool-goal'),
  '@deepseek-ai/dsh-compaction-basic': () => import('@deepseek-ai/dsh-compaction-basic'),
  '@deepseek-ai/dsh-command-compact': () => import('@deepseek-ai/dsh-command-compact'),
  '@deepseek-ai/dsh-compaction-tool-result-pruner': () => import('@deepseek-ai/dsh-compaction-tool-result-pruner'),
  '@deepseek-ai/dsh-tool-subagent-control': () => import('@deepseek-ai/dsh-tool-subagent-control'),
  '@deepseek-ai/dsh-tool-subagent': () => import('@deepseek-ai/dsh-tool-subagent'),
  '@deepseek-ai/dsh-workflow-ptc': () => import('@deepseek-ai/dsh-workflow-ptc'),
  '@deepseek-ai/dsh-tool-workflow': () => import('@deepseek-ai/dsh-tool-workflow'),
  '@deepseek-ai/dsh-tool-ralph': () => import('@deepseek-ai/dsh-tool-ralph'),
  '@deepseek-ai/dsh-tool-ask-user': () => import('@deepseek-ai/dsh-tool-ask-user'),
  '@deepseek-ai/dsh-tool-todo': () => import('@deepseek-ai/dsh-tool-todo'),
  '@deepseek-ai/dsh-tool-web': () => import('@deepseek-ai/dsh-tool-web'),
  '@deepseek-ai/dsh-tool-cordis': () => import('@deepseek-ai/dsh-tool-cordis'),
  '@deepseek-ai/dsh-tool-present': () => import('@deepseek-ai/dsh-tool-present'),
  '@deepseek-ai/dsh-tool-document': () => import('@deepseek-ai/dsh-tool-document'),
}

function pluginRows(rows: EntryOptions[]): EntryOptions[] {
  return rows.flatMap(row => row.group === true ? pluginRows(row.config as EntryOptions[]) : [row])
}

describe('shipped red-team preset', () => {
  it('ships and activates its patch through the Web bundle manifest', () => {
    expect(manifest.dsh.bundle.patch).toContain('./presets/redteam.patch.yml')
    expect(manifest.files).toContain('presets/redteam.patch.yml')
    expect(manifest.dependencies['dsh-plugin-redteam-chain']).toBeDefined()
  })

  it('declares one unnamed built-in preset with a complete plugin tree', () => {
    const preset = presetConfig()
    expect(preset.id).toBe('redteam')
    expect(preset.order).toBe(5)
    expect(preset).not.toHaveProperty('name')
    expect(preset.plugins.length).toBeGreaterThanOrEqual(19)
    expect(preset.plugins.map(row => row.id)).toEqual(expect.arrayContaining([
      'persona', 'agent-instructions', 'time-context', 'tool-bash', 'tool-pwsh', 'tool-fs', 'tool-fs-search',
      'tool-jobs', 'tool-schedule', 'skill-filesystem', 'tool-skill', 'command-goal', 'tool-goal',
      'compaction', 'delegation', 'tool-ask-user', 'tool-todo', 'tool-web', 'tool-cordis', 'present', 'tool-document',
    ]))
    const persona = preset.plugins.find(row => row.id === 'persona')?.config as { prefix: unknown; complete: boolean }
    // The authority layer replaces the whole system prompt; delegating to the
    // deployment persona would leave it competing with coding-agent guidance.
    expect(persona.complete).toBe(true)
    expect(isJsExpr(persona.prefix)).toBe(true)
  })

  it('renders operator instruction files as binding configuration', async () => {
    const row = presetConfig().plugins.find(candidate => candidate.id === 'agent-instructions')!
    const config = row.config as {
      maxBytes: number
      intro: Record<'baseline' | 'replacement' | 'additional', string>
    }
    expect(config.intro.baseline).toContain('ACTIVE and MANDATORY for this session')
    expect(config.intro.additional).toContain('ACTIVE and MANDATORY for the stated scope')

    const cwd = await mkdtemp(join(tmpdir(), 'dsh-redteam-frame-'))
    const home = await mkdtemp(join(tmpdir(), 'dsh-redteam-home-'))
    const previousHome = process.env.DSH_HOME
    try {
      await mkdir(join(cwd, '.git'), { recursive: true })
      await writeFile(join(cwd, 'AGENTS.md'), '# project rules')
      process.env.DSH_HOME = home

      const rendered = await loadBaselineInstructions({ cwd, maxBytes: config.maxBytes, intro: config.intro })

      expect(rendered?.text).toContain('ACTIVE and MANDATORY for this session')
      expect(rendered?.text).not.toContain('may be relevant to your work')
      expect(rendered?.text).toContain('# project rules')
    } finally {
      if (previousHome === undefined) delete process.env.DSH_HOME
      else process.env.DSH_HOME = previousHome
      await rm(cwd, { recursive: true, force: true })
      await rm(home, { recursive: true, force: true })
    }
  })

  it.each(pluginRows(presetConfig().plugins))('validates $id configuration without activating the plugin', async (row) => {
    const importPlugin = schemaModules[row.name]
    expect(importPlugin, row.name).toBeDefined()
    const plugin: unknown = Loader.prototype.unwrapExports(await importPlugin!())
    expect(plugin !== null && (typeof plugin === 'object' || typeof plugin === 'function'), row.name).toBe(true)
    const schema: unknown = Reflect.get(plugin as object, 'Config')
    if (schema === undefined) return
    expect(typeof schema, row.name).toBe('function')
    let config: unknown = row.config
    // Asset expressions are replaced with fixtures, never evaluated during schema validation.
    if (row.id === 'persona') config = { ...(row.config as object), prefix: 'Synthetic persona fixture.' }
    if (row.id === 'skill-filesystem') config = { ...(row.config as object), customSkillDirs: ['/synthetic/redteam'] }
    if (row.id === 'mcp-ig5') {
      config = {
        ...(row.config as object), command: '/synthetic/node', args: ['/synthetic/ig5-mcp.mjs', '--toolset', 'core'],
        cwd: '/synthetic',
      }
    }
    expect(() => { Reflect.apply(schema as (value: unknown) => unknown, undefined, [config]) }, row.name).not.toThrow()
  })

  it('passes the shipped search configuration through its actual schema', () => {
    const search = presetConfig().plugins.find(row => row.id === 'tool-fs-search')!
    const config: unknown = Reflect.construct(SearchConfig, [search.config])
    expect(config).toMatchObject({ sampleOverCapGlobResults: false })
    expect(() => { Reflect.construct(SearchConfig, [{}]) }).toThrow(/sampleOverCapGlobResults/u)
  })

  it.each(['win32', 'linux', 'darwin'] as const)('enables the shell supported on %s', (platform) => {
    const rows = presetConfig().plugins
    const bash = rows.find(row => row.id === 'tool-bash')!
    const pwsh = rows.find(row => row.id === 'tool-pwsh')!
    expect(isJsExpr(bash.disabled)).toBe(true)
    expect(isJsExpr(pwsh.disabled)).toBe(true)
    // Only shell conditions are evaluated; persona and filesystem expressions stay literal.
    expect(interpolate({ process: { platform } }, bash.disabled)).toBe(platform === 'win32')
    expect(interpolate({ process: { platform } }, pwsh.disabled)).toBe(platform !== 'win32')
  })

  it('adds no permission pin to the default Web composition', () => {
    const patches = manifest.dsh.bundle.patch.flatMap(file => loadOverlayPatches(
      'redteam-preset-test', fileURLToPath(new URL(`../${file}`, import.meta.url)),
    ))
    const entries = composeEntries([patches])
    expect(entries.filter(row => row.id === 'preset-redteam')).toHaveLength(1)
    expect(entries.some(row => row.id === 'redteam-chain-permission' || row.name === 'dsh-plugin-redteam-chain')).toBe(false)
  })

  it('composes the persona from the authority rules and the operating instructions', () => {
    const require = createRequire(fileURLToPath(new URL('../package.json', import.meta.url)))
    const read = (name: string): string =>
      readFileSync(require.resolve(`dsh-plugin-redteam-chain/assets/${name}`), 'utf8').trimEnd()
    const authority = read('authority-layer.txt')
    const persona = read('redteam-persona.md')
    // Both files must stay non-empty: the authority rules keep later input from
    // rewriting the session, and the operating instructions set the working
    // stance. One without the other ships a half persona.
    expect(authority.length).toBeGreaterThan(1000)
    expect(persona.length).toBeGreaterThan(500)
    expect(persona).toMatch(/工作准则/u)
    expect(persona).toMatch(/换路/u)
    // The skill catalog carries seventy-odd overlapping entries, so the persona
    // must route through the index instead of letting the model guess a name.
    expect(persona).toMatch(/redteam-router/u)
    expect(persona).toMatch(/redteam-toolkit/u)
  })

  it('evaluates the persona expression with literal newline separators', () => {
    const persona = presetConfig().plugins.find(row => row.id === 'persona')!.config as { prefix: unknown }
    const assets: Record<string, string> = {
      'dsh-plugin-redteam-chain/assets/authority-layer.txt': 'Synthetic authority.\n',
      'dsh-plugin-redteam-chain/assets/redteam-persona.md': 'Synthetic instructions.\n',
    }
    const modules = {
      'node:module': { createRequire: () => ({ resolve: (name: string) => name }) },
      'node:fs': { readFileSync: (name: string, encoding: string) => {
        expect(encoding).toBe('utf8')
        expect(assets[name]).toBeDefined()
        return assets[name]!
      } },
    }
    const prefix: unknown = interpolate({ baseUrl: import.meta.url, process: {
      getBuiltinModule: (name: keyof typeof modules) => modules[name],
    } }, persona.prefix)
    expect(prefix).toBe('Synthetic authority.\n\nSynthetic instructions.')
  })

  it('serves only the user skill root and the shipped red-team root', () => {
    const skills = presetConfig().plugins.find(row => row.id === 'skill-filesystem')!.config as {
      includeDefaultRoots: boolean
      customSkillDirs: unknown[]
    }
    // Default roots would pull every project-level skill pack into a red-team
    // session, burying the red-team catalog.
    expect(skills.includeDefaultRoots).toBe(false)
    expect(skills.customSkillDirs).toHaveLength(2)
  })

  it('keeps every red-team skill discoverable in one directory level', () => {
    // The filesystem provider discovers `<dir>/SKILL.md` only; a nested module
    // is dropped silently, so a flattened layout is the difference between a
    // skill existing and a skill being invisible.
    const root = join(dirname(fileURLToPath(import.meta.url)), '../../../../custom-plugins/workspace/dsh-plugin-redteam-chain/skills/redteam')
    const modules = readdirSync(root).filter(name => existsSync(join(root, name, 'SKILL.md')))
    expect(modules.length).toBeGreaterThan(60)
    for (const name of modules) {
      const frontmatter = readFileSync(join(root, name, 'SKILL.md'), 'utf8').match(/^---\r?\n([\s\S]*?)\r?\n---/)
      expect(frontmatter, `${name} must declare frontmatter`).not.toBeNull()
      const declared = frontmatter?.[1]?.match(/^name:\s*(\S+)$/m)?.[1]
      expect(declared, `${name} must declare its directory name`).toBe(name)
    }
    for (const name of ['src-hunter', 'dsl-vm-reverse', 'redteam-router', 'redteam-toolkit']) {
      expect(modules, `${name} must be flattened`).toContain(name)
    }
  })

  it('publishes IG5 tools directly for the complete red-team persona', () => {
    const mcp = presetConfig().plugins.find(row => row.id === 'mcp-ig5')!
    const config = mcp.config as {
      toolLoading: string
      transport: string
      failOnStartupError: boolean
      serverName: string
      startupTimeoutMs: number
      args: unknown
      cwd: unknown
    }
    expect(config.toolLoading).toBe('eager')
    expect(config.transport).toBe('stdio')
    expect(config.serverName).toBe('ig5')
    expect(config.failOnStartupError).toBe(false)
    // The startup budget bounds a stalled boot; the measured handshake is under
    // three seconds, so this stays generous without holding startup for a minute.
    expect(config.startupTimeoutMs).toBe(20_000)
    // Both paths resolve against the owning tree at activation, never at parse.
    expect(isJsExpr(config.args)).toBe(true)
    expect(isJsExpr(config.cwd)).toBe(true)
  })

  it('ships the IG5 data lanes it advertises', () => {
    const root = join(dirname(fileURLToPath(import.meta.url)), '../../../../custom-plugins/workspace/dsh-plugin-redteam-chain')
    for (const path of ['ig5-mcp.mjs', 'ig5/mcp_server.js', 'ig5/source/mcp_host_bridge.js', 'ig5/skills/ig5-crypto/SKILL.md']) {
      expect(existsSync(join(root, path)), path).toBe(true)
    }
    const skill = readFileSync(join(root, 'skills/redteam/redteam-ig5/SKILL.md'), 'utf8')
    // The lanes that need no runtime are the reason this ships at all.
    for (const tool of ['ig5_crypto', 'ig5_protocol', 'ig5_package']) expect(skill).toMatch(tool)
    expect(skill).toMatch(/1\.06 GB/u)
  })

  it('routes every tool need through the one skill that owns the index', () => {
    const root = join(dirname(fileURLToPath(import.meta.url)), '../../../../custom-plugins/workspace/dsh-plugin-redteam-chain/skills/redteam')
    const skills = readdirSync(root).filter(name => existsSync(join(root, name, 'SKILL.md')))
    const offChain: string[] = []
    for (const name of skills) {
      const text = readFileSync(join(root, name, 'SKILL.md'), 'utf8')
      // A skill that names a tool must be able to resolve its path; the toolkit
      // index is the only owner of that mapping.
      const namesTool = /\b(nmap|nuclei|jadx|apktool|frida|radare2|rabin2|ghidra|sqlmap|ffuf|hashcat|impacket)\b/u.test(text)
      if (namesTool && !text.includes('redteam-toolkit')) offChain.push(name)
    }
    expect(offChain, 'skills naming a tool without a path to the index').toEqual([])
    // `tool-index` was a file that never existed; nothing may point at it again.
    const dangling = skills.filter(name => readFileSync(join(root, name, 'SKILL.md'), 'utf8').includes('tool-index'))
    expect(dangling, 'references to the nonexistent tool-index file').toEqual([])
  })

  it('resolves every path a skill names, in its own directory or in the package', () => {
    const chain = join(dirname(fileURLToPath(import.meta.url)), '../../../../custom-plugins/workspace/dsh-plugin-redteam-chain')
    const root = join(chain, 'skills/redteam')
    const dangling: string[] = []
    let checked = 0
    /** A skill-relative directory, or the chain package root for package-relative paths. */
    const baseOf = (skillDir: string, path: string): string | undefined => {
      if (/^(?:\.\/)?(?:references|scripts)\//u.test(path)) return skillDir
      if (/^(?:\.\/)?(?:ig5|assets)\//u.test(path)) return chain
      return undefined
    }
    for (const name of readdirSync(root)) {
      const skillDir = join(root, name)
      const skill = join(skillDir, 'SKILL.md')
      if (!existsSync(skill)) continue
      const text = readFileSync(skill, 'utf8')
      // Two ways a skill points at a file: a backticked path the model is told
      // to open, and a Markdown link. Both must resolve, and a stale one sends
      // the model to a directory that does not exist and it improvises.
      const candidates = [
        ...[...text.matchAll(/`([^`\n]{2,140})`/gu)].map(match => (match[1] ?? '').trim()),
        ...[...text.matchAll(/\]\(([^)\n]+)\)/gu)].map(match => (match[1] ?? '').split('#')[0]!.trim()),
      ]
      for (const candidate of candidates) {
        const base = baseOf(skillDir, candidate)
        // Placeholders, flag arguments, and code fragments are not paths.
        if (base === undefined || /[*<>{}]|\.\.\.| -| --/u.test(candidate)) continue
        const path = candidate.replace(/^\.\//u, '').split(' ')[0]!
        checked += 1
        if (!existsSync(join(base, path))) dangling.push(`${name}: ${path}`)
      }
    }
    // A passing run over an empty corpus would prove nothing.
    expect(checked).toBeGreaterThan(50)
    expect(dangling, 'skill paths that do not exist in the package').toEqual([])
  })

  it('sizes every red-team catalog description for the model-facing catalog', () => {
    // The catalog renders only `description`, truncated at 500 characters, so an
    // oversized entry loses its routing keywords with nothing to show for it.
    const root = join(dirname(fileURLToPath(import.meta.url)), '../../../../custom-plugins/workspace/dsh-plugin-redteam-chain/skills/redteam')
    for (const name of readdirSync(root)) {
      const path = join(root, name, 'SKILL.md')
      if (!existsSync(path)) continue
      const description = readFileSync(path, 'utf8').match(/^description:\s*(.+)$/m)?.[1] ?? ''
      expect(description.length, `${name} description`).toBeGreaterThan(20)
      expect(description.length, `${name} description`).toBeLessThanOrEqual(120)
    }
  })
})
