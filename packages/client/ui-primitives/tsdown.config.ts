import { join } from 'node:path'
import { Rolldown, type UserConfig } from 'tsdown'
import { clientBundle } from '../tsdown.client.ts'

const workerId = '\0dsh-highlight-worker'
const highlightWorker: NonNullable<UserConfig['plugins']> = [{
  name: 'dsh-highlight-worker',
  resolveId(source) { return source === './highlight-worker.ts?raw' ? workerId : null },
  async load(id) {
    if (id !== workerId) return null
    // The shared client already imports Shiki and owns its dependency notices.
    const bundle = await Rolldown.rolldown({
      input: join(import.meta.dirname, 'src/client/markdown/highlight-worker.ts'),
      platform: 'browser',
    })
    try {
      const result = await bundle.generate({ format: 'iife', minify: true })
      const chunk = result.output[0]
      if (chunk?.type !== 'chunk') throw new Error('Missing syntax highlighter worker')
      for (const path of Object.keys(chunk.modules)) this.addWatchFile(path)
      return `export default ${JSON.stringify(chunk.code)};`
    } finally { await bundle.close() }
  },
}]

// The Host entry is hand-written JavaScript, so tsc emits nothing for it under lib/types.
const bundle = clientBundle(import.meta.dirname, ['src/index.js'])
export default (options: Parameters<typeof bundle>[0]): UserConfig[] =>
  bundle(options).map(config => config.name?.endsWith('/client') === true
    ? { ...config, plugins: [config.plugins, highlightWorker] }
    : config)
