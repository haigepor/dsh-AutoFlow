/** Exercise live commentary settings through the shipped headless Loader tree. */
import { writeFile } from 'node:fs/promises'
import { resolveConfigPath } from '@deepseek-ai/dsh-app-boot'
import { runFixtureTurn } from '@deepseek-ai/dsh-loader-smoke'
import { bootProductionProfile } from '../../../../test-support/loader-smoke/tests/fixtures/production-profile.ts'

const configPath = process.argv[2]
if (configPath === undefined) throw new Error('commentary driver requires a config path')
const ctx = await bootProductionProfile({
  binName: 'commentary-loader',
  profile: 'headless',
  overlayPaths: [resolveConfigPath(configPath, undefined)],
})
try {
  const entry = [...ctx.loader.entries()].find(candidate => candidate.options.id === 'commentary-guidance')
  if (entry?.fiber === undefined) throw new Error('shipped profile did not mount commentary guidance')
  const fiber = entry.fiber
  await writeFile('progress.txt', 'Ready for verification.', 'utf8')
  const outputs: string[] = []
  const snapshots: string[] = []
  const trace: string[] = []
  const turn = async () => {
    const result = await runFixtureTurn(ctx, {
      task: 'report current commentary state',
      onEvent: (_sessionId, event) => {
        if (event.type === 'tool/result') trace.push(event.data.message.isError ? 'failed' : 'read')
        if (event.type === 'user/message' && event.data.source.kind === 'commentary-guidance') trace.push('quiet')
        if (event.type !== 'user/message' || event.data.source.kind !== 'runtime-context') return
        snapshots.push(event.data.content.filter(block => block.type === 'text').map(block => block.text).join('\n'))
      },
    })
    outputs.push(result.output)
  }
  /** Write one setting without remounting the entry, then run a turn. */
  const apply = async (config: { enabled?: boolean; detail?: string; titleLanguage?: string }) => {
    fiber.resolveConfig(config)
    await entry.update({ config })
    await ctx.loader.await()
    await turn()
  }
  await turn()
  await turn()
  for (const enabled of [false, true]) await apply({ enabled, detail: 'standard' })
  for (const detail of ['concise', 'detailed', 'standard']) await apply({ enabled: true, detail })
  await apply({ titleLanguage: 'zh' })
  await fiber.dispose()
  const removed = !(await ctx.systemPrompt.assemble()).contexts.some(context => ['commentary-guidance', 'final-answer-guidance', 'step-title-language'].includes(context.name))
  await writeFile('commentary-report.json', JSON.stringify({
    outputs,
    trace,
    finalAnswers: snapshots.map(text => text.includes('one compact Markdown table') && text.includes('no collapsible panels')),
    snapshotStates: snapshots.map(text => text.includes('# Responsiveness')),
    titleLanguages: snapshots.map(text => /verb-noun titles in ([^,]+) for new work steps/.exec(text)?.[1]),
    sameFiber: entry.fiber === fiber,
    removed,
  }))
} finally {
  await ctx.fiber.dispose()
}
