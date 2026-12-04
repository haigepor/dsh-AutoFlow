/** Build the production search canvas for keyless browser acceptance. */
import { build } from 'esbuild'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { resolve, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createRequire } from 'node:module'
const root = fileURLToPath(new URL('../../../../../', import.meta.url)), outdir = resolve(root, '.playwright-mcp/search-agent-canvas')
const require = createRequire(resolve(root, 'packages/client/ui-primitives/package.json'))
await mkdir(outdir, { recursive: true })
await build({ absWorkingDir: root, entryPoints: ['custom-plugins/workspace/dsh-plugin-visual-curator/tests/fixtures/search-agent-canvas.mjs'], outdir, bundle: true, platform: 'browser', format: 'iife', target: 'es2022', alias: { '@deepseek-ai/dsh-client-ui-primitives': resolve(root, 'packages/client/ui-primitives/src/index.ts'), react: dirname(require.resolve('react')), 'react-dom/client': require.resolve('react-dom/client'), 'react-dom': dirname(require.resolve('react-dom')) }, loader: { '.module.css': 'local-css', '.webp': 'dataurl', '.png': 'dataurl', '.woff': 'file', '.woff2': 'file', '.ttf': 'file' }, plugins: [{ name: 'plugin-css-text', setup(api) { api.onLoad({ filter: /visual-curator[\\/]src[\\/]client[\\/]entry\.css$/ }, async args => ({ contents: await readFile(args.path, 'utf8'), loader: 'text' })) } }] })
await writeFile(resolve(outdir, 'index.html'), '<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="icon" href="data:,"><link rel="stylesheet" href="search-agent-canvas.css"><style>html,body,#root{height:100%;margin:0}body{font-family:system-ui;background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary)}#root{display:flex;overflow:hidden}</style><body data-ds-dark-theme><div id="root"></div><script src="search-agent-canvas.js"></script></body></html>\n', 'utf8')
console.log(outdir)
