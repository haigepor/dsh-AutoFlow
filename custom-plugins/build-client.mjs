/** Build the independent plugins' lightweight entry and on-demand workbench for the application module loader. */
import { readFile, writeFile, mkdir } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { join, resolve } from 'node:path'

/**
 * Keep each CJS factory self-contained; shared React and controls come from the application module table.
 * @param {{ root: string, output: string }} options Plugin sources and destination package directory.
 * @returns {Promise<void>} Resolves after both registered browser factories are written.
 */
export async function buildClient({ root, output }) {
  const { build } = createRequire(join(root, 'package.json'))('esbuild')
  const { name } = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'))
  const workbench = resolve(root, 'src/client/lazy-workbench.tsx')
  const options = {
    absWorkingDir: root, bundle: true, write: false, format: 'cjs', platform: 'browser', target: 'es2022',
    external: ['react', 'react-dom', 'react/jsx-runtime', '@deepseek-ai/dsh-client-ui-primitives/client'],
    loader: { '.css': 'text', '.webp': 'dataurl', '.png': 'dataurl' }, minify: true, legalComments: 'none',
    supported: { 'template-literal': false },
    plugins: [{
      name: 'workbench-chunk',
      setup(builder) {
        builder.onResolve({ filter: /lazy-workbench\.tsx$/ }, args => {
          if (args.kind === 'dynamic-import' && resolve(args.resolveDir, args.path) === workbench) {
            return { path: './client.workbench.js', external: true }
          }
        })
      },
    }],
  }
  const entry = await build({ ...options, entryPoints: ['src/client/index.ts'], outfile: 'client.js' })
  const chunk = await build({ ...options, entryPoints: [workbench], outfile: 'client.workbench.js' })
  const imports = /\bimport\((['"])\.\/client\.workbench\.js\1\)/g
  const code = entry.outputFiles[0].text
  if (!imports.test(code)) throw new Error(`${name}: client entry must dynamically import ./lazy-workbench.tsx`)
  const entryCode = code.replace(imports, 'require.async("./client.workbench.js")')
  const factory = (code, chunk) => `window.__ModuleLoader__.load({id:${JSON.stringify(name)},${chunk ? `chunk:${JSON.stringify(chunk)},` : ''}factory(require){const module={exports:{}};const exports=module.exports;\n${code}\nreturn module.exports;}});\n`
  await mkdir(output, { recursive: true })
  await writeFile(join(output, 'client.workbench.js'), factory(chunk.outputFiles[0].text, 'client.workbench.js'), 'utf8')
  // The entry's file stamp publishes the completed generation to Host HMR.
  await writeFile(join(output, 'client.js'), factory(entryCode), 'utf8')
}
