/** Build independent Host and Client entries using the application's React runtime. */
import { build } from 'esbuild'
import { fileURLToPath } from 'node:url'
import { resolve } from 'node:path'
import { buildClient } from '../../../build-client.mjs'

const root = fileURLToPath(new URL('../', import.meta.url))
const output = process.argv[2] === '--outdir' && process.argv[3] ? resolve(process.argv[3]) : root
await build({ absWorkingDir: root, entryPoints: ['src/host/plugin.ts'], outfile: resolve(output, 'index.js'), bundle: true, packages: 'external', platform: 'node', format: 'esm', target: 'node22.19' })
await buildClient({ root, output })
