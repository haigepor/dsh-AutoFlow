import { build } from 'esbuild'
import { fileURLToPath } from 'node:url'
import { resolve } from 'node:path'
import { buildClient } from '../../../build-client.mjs'

const root = fileURLToPath(new URL('../', import.meta.url))
const output = process.argv[2] === '--outdir' && process.argv[3] ? resolve(process.argv[3]) : root
const pickerRoot = new URL('../../../../packages/host/directory-picker-native/src/', import.meta.url)
const commandRoot = new URL('../../../../packages/util/native-command/src/', import.meta.url)
await build({ absWorkingDir: root, entryPoints: { index: 'src/host/plugin-entry.ts', 'curator-runtime': 'src/host/plugin.ts', agent: 'src/host/agent.ts', tools: 'src/host/tools.ts', skill: 'src/host/skill.ts', page: 'src/host/page.ts' }, outdir: output, bundle: true, packages: 'external', external: ['./curator-runtime.js'], platform: 'node', format: 'esm', target: 'node22.19', sourcemap: false,
  plugins: [{ name: 'packaged-native-picker', setup(builder) {
    // Published 0.2.2-alpha.2 omits the image/reference exports used by this plugin.
    builder.onResolve({ filter: /^@deepseek-ai\/dsh-host-directory-picker-native(?:\/native-picker)?$/ }, () => ({ path: fileURLToPath(new URL('native-picker.ts', pickerRoot)) }))
    builder.onResolve({ filter: /^@deepseek-ai\/dsh-native-command$/ }, () => ({ path: fileURLToPath(new URL('index.ts', commandRoot)) }))
  } }],
})
await build({ absWorkingDir: root, entryPoints: [fileURLToPath(new URL('win32-dialog-worker.ts', pickerRoot))], outfile: resolve(output, 'worker.cjs'), bundle: true, packages: 'external', platform: 'node', format: 'cjs', target: 'node22.19', sourcemap: false })
await buildClient({ root, output })
