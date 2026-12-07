#!/usr/bin/env node
/**
 * Verify every red-team skill parses under this repository's frontmatter rules.
 *
 * The purge sources carry fields this repository ignores (`role`, `enabled`);
 * an unsupported *invocation* key would instead fail discovery, so the check
 * runs the real parser rather than a regex.
 */
import { readdirSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import { parseSkillDocument } from '../../../../packages/skill/skill-filesystem/src/document.ts'

const root = fileURLToPath(new URL('../skills/redteam/', import.meta.url))
const failures = []
let checked = 0

for (const entry of readdirSync(root, { withFileTypes: true })) {
  if (!entry.isDirectory()) continue
  const file = join(root, entry.name, 'SKILL.md')
  try {
    const parsed = parseSkillDocument(readFileSync(file, 'utf8'))
    if (parsed.name !== entry.name) {
      failures.push(`${entry.name}: frontmatter name "${parsed.name}" does not match its directory`)
    }
    checked += 1
  } catch (error) {
    failures.push(`${entry.name}: ${error instanceof Error ? error.message : String(error)}`)
  }
}

if (failures.length > 0) {
  for (const failure of failures) console.error(`FAIL ${failure}`)
  process.exit(1)
}
console.log(`${checked} red-team skills parse`)
