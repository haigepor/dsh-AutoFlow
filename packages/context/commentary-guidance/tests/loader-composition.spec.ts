/** Shipped-profile model requests and durable snapshots follow the live switch. */
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { LOADER_SMOKE_TEST_TIMEOUT_MS, runLoaderSmoke } from '@deepseek-ai/dsh-loader-smoke'

const driver = fileURLToPath(new URL('./fixtures/driver.ts', import.meta.url))
const configPath = fileURLToPath(new URL('./fixtures/commentary.patch.yml', import.meta.url))
const tsconfigPath = fileURLToPath(new URL('../../../../tsconfig.json', import.meta.url))

describe('commentary guidance in the shipped headless profile', () => {
  it('updates model-visible and logged context without remounting, then unregisters on disposal', async () => {
    const { stderr } = await runLoaderSmoke({
      label: 'commentary guidance profile',
      tempDirPrefix: 'commentary-loader-',
      binScript: driver,
      libBinScript: driver,
      configPath,
      tsconfigPath,
      inspect: async (cwd) => {
        const report: unknown = JSON.parse(await readFile(join(cwd, 'commentary-report.json'), 'utf8'))
        expect(report).toEqual({
          trace: ['read', 'quiet'],
          outputs: [
            'quiet after tools',
            'guidance standard',
            'guidance disabled',
            'guidance standard',
            'guidance concise',
            'guidance detailed',
            'guidance standard',
            'guidance standard',
          ],
          // The second turn repeats identical text, so the session records no new context row.
          finalAnswers: Array<boolean>(7).fill(true),
          snapshotStates: [true, false, true, true, true, true, true],
          titleLanguages: [...Array<string>(6).fill('English'), 'Simplified Chinese'],
          sameFiber: true,
          removed: true,
        })
      },
    })
    expect(stderr).not.toContain('UNHANDLED')
  }, LOADER_SMOKE_TEST_TIMEOUT_MS)
})
