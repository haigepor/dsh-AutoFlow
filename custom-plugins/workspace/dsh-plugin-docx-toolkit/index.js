/** Bundled skill provider registering the `docx-toolkit` Word workflow. */
import { readFile } from 'node:fs/promises'
import { join, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

export const name = 'docx-toolkit'
export const inject = ['skills']

const SKILL_NAME = 'docx-toolkit'
const BUNDLED_RANK = 10

function parseFrontmatter(raw) {
  const match = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/u.exec(raw)
  if (!match) return { description: 'Word document toolkit workflow.', content: raw.trim() }
  const descMatch = /^description:\s*(.+)$/mu.exec(match[1])
  const description = descMatch ? descMatch[1].trim().replace(/^["']|["']$/g, '') : 'Word document toolkit workflow.'
  return { description, content: raw.slice(match[0].length).trim() }
}

/** Register the `docx-toolkit` skill provider with Cordis lifecycle cleanup. */
export function apply(ctx) {
  const skillRoot = fileURLToPath(new URL('./skills/', import.meta.url))
  const skillDir = join(skillRoot, SKILL_NAME)
  const skillFile = join(skillDir, 'SKILL.md')

  ctx.skills.registerProvider(() => ({
    name: 'dsh-plugin-docx-toolkit',
    async list(options) {
      try {
        const raw = await readFile(skillFile, { encoding: 'utf8', signal: options?.signal })
        const { description } = parseFrontmatter(raw)
        return {
          complete: true,
          candidates: [{
            name: SKILL_NAME,
            description,
            invocation: { modelInvocable: true, userInvocable: true },
            provider: 'dsh-plugin-docx-toolkit',
            source: 'bundled',
            rank: BUNDLED_RANK,
            resourceBase: { kind: 'directory', path: skillDir.split(sep).join('/') },
            locator: skillFile,
          }],
        }
      } catch (error) {
        ctx.logger?.warn?.(`dsh-plugin-docx-toolkit: unavailable: ${String(error)}`)
        return { complete: true, candidates: [] }
      }
    },
    async get(candidate, options) {
      const raw = await readFile(skillFile, { encoding: 'utf8', signal: options?.signal })
      const { content } = parseFrontmatter(raw)
      const { rank: _rank, locator: _locator, ...summary } = candidate
      return { ...summary, content }
    },
  }))
}
