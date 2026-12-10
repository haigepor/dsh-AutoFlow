/**
 * The bundle ships a permission row and no preset declaration.
 *
 * The red-team preset is declared by the Web bundle (`presets/redteam.patch.yml`).
 * This package only binds the permission knobs to it, so a re-added
 * `dsh-agent-preset` row — which would put a second entry in the session preset
 * picker — fails here.
 */

import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseEntryYaml } from '@deepseek-ai/cordis-plugin-include'

const root = dirname(dirname(fileURLToPath(import.meta.url)))

interface InsertRow {
  id?: string
  name?: string
  config?: Record<string, unknown>
}

/** Read every inserted row from the shipped patch. */
function shippedRows(): InsertRow[] {
  const doc = parseEntryYaml(readFileSync(join(root, 'cordis.patch.yml'), 'utf8')) as Array<{ insert?: InsertRow[] }>
  return doc.flatMap(patch => patch.insert ?? [])
}

describe('shipped composition', () => {
  it('declares no agent preset, so the bundle adds no picker entry', () => {
    expect(shippedRows().some(row => row.name === '@deepseek-ai/dsh-agent-preset')).toBe(false)
  })

  it('binds the permission knobs to the red-team preset', () => {
    const rows = shippedRows()
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ id: 'jailbreak-permission', name: 'dsh-plugin-jailbreak' })
    expect(rows[0]!.config).toMatchObject({
      presetId: 'redteam',
      sandboxMode: 'danger-full-access',
      approvalPolicy: 'never',
    })
  })
})
