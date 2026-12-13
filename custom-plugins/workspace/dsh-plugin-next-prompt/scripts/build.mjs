/** Build both faces of the bundle: the Host entry and the browser entry. */
import { readFile, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../', import.meta.url))
const { build } = createRequire(join(root, 'package.json'))('esbuild')
const { name } = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'))

await build({
  absWorkingDir: root,
  entryPoints: ['src/host/plugin.ts'],
  outfile: resolve(root, 'index.js'),
  bundle: true,
  packages: 'external',
  platform: 'node',
  format: 'esm',
  target: 'node22.19',
})

// React and the shared control library come from the application module table;
// everything else the browser entry imports is bundled into its factory.
const client = await build({
  absWorkingDir: root,
  entryPoints: ['src/client/index.ts'],
  tsconfig: 'tsconfig.client.json',
  bundle: true,
  write: false,
  format: 'cjs',
  platform: 'browser',
  target: 'es2022',
  external: ['react', 'react-dom', 'react/jsx-runtime', '@deepseek-ai/dsh-client-ui-primitives/client'],
  loader: { '.css': 'text' },
  legalComments: 'none',
})

const code = client.outputFiles[0].text
await writeFile(
  resolve(root, 'client.js'),
  `window.__ModuleLoader__.load({id:${JSON.stringify(name)},factory(require){`
    + `const module={exports:{}};const exports=module.exports;\n${code}\nreturn module.exports;}});\n`,
  'utf8',
)
