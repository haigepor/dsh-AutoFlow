/** Build the Host entry with the workspace's shared esbuild configuration. */
import { build } from 'esbuild'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../', import.meta.url))
const output = process.argv[2] === '--outdir' && process.argv[3] ? resolve(process.argv[3]) : root
await build({
  absWorkingDir: root,
  entryPoints: ['src/host/plugin.ts'],
  outfile: resolve(output, 'index.js'),
  bundle: true,
  packages: 'external',
  platform: 'node',
  format: 'esm',
  target: 'node22.19',
})
