#!/usr/bin/env node
/**
 * IG5 data-lane MCP entry for the red-team preset.
 *
 * Vendored from dsh-infinite-gen-5@1.6.0 (`ig5/`). The upstream package pairs
 * its tools with a 1.06 GB Ghidra/x64dbg runtime that this preset does not
 * ship, so the default toolset is `core` and the engine lanes report their own
 * missing-runtime error. `ig5_crypto`, `ig5_protocol` and `ig5_package` run on
 * plain Node and need no runtime.
 */
import { spawn } from 'node:child_process'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const location = dirname(fileURLToPath(import.meta.url))
// IG5's file identity checks require physical files outside Electron's ASAR archive.
const here = process.versions.electron
  ? location.replace(/\.asar(?=[\\/])/u, '.asar.unpacked')
  : location
const server = join(here, 'ig5', 'mcp_server.js')

const child = spawn(process.execPath, [server, ...process.argv.slice(2)], {
  stdio: 'inherit',
  cwd: here,
  env: { ...process.env, IG5_TOOLSET: process.env.IG5_TOOLSET ?? 'core' },
})

child.on('exit', code => process.exit(code ?? 0))
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => child.kill(signal))
}
