/** UI regressions keep the independent plugin outside the core composite programs. */
import base from '../../../../vitest.config.ts'
import tsconfigPaths from 'vite-tsconfig-paths'
const { projects: _projects, ...test } = base.test
export default { ...base, plugins: [...base.plugins, tsconfigPaths({ projects: ['./tsconfig.base.json'], loose: true })], test: { ...test, include: ['custom-plugins/workspace/dsh-plugin-visual-curator/tests/*.client.spec.jsx'] } }
