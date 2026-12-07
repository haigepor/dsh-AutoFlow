/** Bundled skill entry links resolve locally and the toolkit template stays separate from machine state. */
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, it } from 'vitest'

const root = fileURLToPath(new URL('../../../../custom-plugins/workspace/dsh-plugin-redteam-chain/skills/redteam/', import.meta.url))

it('resolves each relative resource linked from a red-team skill entry', () => {
  const missing: string[] = []
  for (const directory of readdirSync(root)) {
    const file = resolve(root, directory, 'SKILL.md')
    if (!existsSync(file)) continue
    const text = readFileSync(file, 'utf8').replace(/^(`{3,}|~{3,})[^\n]*\n[\s\S]*?^\1\s*$/gmu, '')
    for (const match of text.matchAll(/\[[^\]\n]+\]\(([^)\s]+)\)/gu)) {
      const target = match[1]!
      if (/^(?:[a-z]+:|#)/iu.test(target)) continue
      const local = resolve(dirname(file), decodeURIComponent(target.split('#')[0]!))
      if (!existsSync(local) || !statSync(local).isFile()) missing.push(`${directory}: ${target}`)
    }
  }
  expect(missing).toEqual([])
})

it('covers the toolkit groups with an unverified catalog and user-owned validation records', () => {
  const catalog = readFileSync(resolve(root, 'redteam-toolkit/references/tool-catalog.md'), 'utf8')
  const rows = catalog.split('\n').filter(line => /^\| [a-z]/u.test(line))
  for (const name of ['katana', 'capstone', 'netexec', 'pe-sieve', 'volatility3', 'cyberchef-cli']) {
    expect(rows.some(row => row.startsWith(`| ${name} |`)), name).toBe(true)
  }
  expect(rows.every(row => /\| (unknown|manual) \|$/u.test(row))).toBe(true)
  const toolkit = readFileSync(resolve(root, 'redteam-toolkit/SKILL.md'), 'utf8')
  expect(toolkit).toContain('redteam/toolkit/index.md')
  expect(toolkit).toContain('验证命令 | 验证时间 | 结果摘要')
  for (const directory of readdirSync(root)) {
    const references = resolve(root, directory, 'references')
    if (!existsSync(references)) continue
    for (const name of readdirSync(references).filter(name => name.endsWith('.md'))) {
      expect(readFileSync(resolve(references, name), 'utf8'), `${directory}/${name}`).not.toMatch(/tool-index|refresh-tool-index/u)
    }
  }
})
