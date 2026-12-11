/** Host route and command behavior of the experimental GitHub CLI setup plugin. */
import { Context } from '@deepseek-ai/cordis'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { afterEach, expect, it, vi } from 'vitest'
import GitHubCli from '../src/index.ts'

const roots: Context[] = []
afterEach(async () => {
  await Promise.all(roots.splice(0).map(root => root.fiber.dispose()))
})

interface FakeCommand {
  readonly exitCode?: number
  readonly stdout?: string
  readonly stderr?: string
  readonly throws?: Error
}

function output(exitCode = 0, stdout = '', stderr = ''): FakeCommand {
  return { exitCode, stdout, stderr }
}

function handle(command: FakeCommand): Record<string, unknown> {
  if (command.throws !== undefined) throw command.throws
  return {
    stdin: undefined,
    stdout: undefined,
    stderr: undefined,
    control: undefined,
    collected: {
      stdout: { readFrom: () => ({ text: command.stdout ?? '', nextOffset: 0, lossy: false }) },
      stderr: { readFrom: () => ({ text: command.stderr ?? '', nextOffset: 0, lossy: false }) },
    },
    done: Promise.resolve({ exitCode: command.exitCode ?? 0, signal: null }),
    terminate: () => {},
    waitForExit: async () => true,
  }
}

function bench(options: {
  readonly platform?: 'win32' | 'darwin' | 'linux' | 'other'
  readonly ghPath?: string | null
  readonly installer?: boolean
  readonly commands?: Readonly<Record<string, FakeCommand>>
} = {}) {
  const ctx = new Context()
  roots.push(ctx)
  const routes = new Map<string, { handler: (req: IncomingMessage, res: ServerResponse) => Promise<void> | void }>()
  const resolveExecutable = vi.fn(async (name: string) => {
    if (options.ghPath !== null && name === 'gh') return options.ghPath ?? 'C:\\gh.exe'
    if ((name === 'winget' || name === 'brew') && options.installer !== false) return `C:\\${name}.exe`
    throw new Error(`missing ${name}`)
  })
  const spawn = vi.fn((spec: { argv: readonly string[] }) => {
    const key = spec.argv.slice(1).join(' ')
    return handle(options.commands?.[key] ?? output())
  })
  ctx.provide('webServer', {
    register: vi.fn((route: { path: string; handler: (req: IncomingMessage, res: ServerResponse) => Promise<void> | void }) => {
      routes.set(route.path, { handler: route.handler })
      return () => { routes.delete(route.path) }
    }),
  } as never)
  ctx.provide('subprocess', { resolveExecutable, spawn } as never)
  return { ctx, routes, resolveExecutable, spawn }
}

async function serviceOf(benchmark: ReturnType<typeof bench>, options: { platform?: 'win32' | 'darwin' | 'linux' | 'other'; exists?: (path: string) => boolean; prependPath?: (path: string) => void } = {}) {
  const fiber = benchmark.ctx.plugin(GitHubCli, { platform: 'win32', ...options })
  await fiber
  const service = benchmark.ctx.get('githubCli')
  if (service === undefined) throw new Error('githubCli did not start')
  return service
}

it('reports missing, unauthenticated, and authenticated GitHub CLI states', async () => {
  const missing = bench({ ghPath: null })
  const missingService = await serviceOf(missing, { platform: 'win32' })
  expect(await missingService.status()).toMatchObject({
    installed: false, installable: true, loginCommand: '"gh" auth login --hostname github.com --git-protocol https --web',
  })

  const signedOut = bench({ ghPath: 'C:\\gh.exe', commands: {
    '--version': output(0, 'gh version 2.83.2\n'),
    'auth status --hostname github.com': output(1, '', 'You are not logged into any GitHub hosts.\n'),
  } })
  expect(await (await serviceOf(signedOut)).status()).toMatchObject({
    installed: true, version: '2.83.2', authenticated: false, message: 'You are not logged into any GitHub hosts.',
  })

  const signedIn = bench({ ghPath: 'C:\\gh.exe', commands: {
    '--version': output(0, 'gh version 2.83.2\n'),
    'auth status --hostname github.com': output(0, 'Logged in to github.com account octocat (keyring)\n'),
  } })
  expect(await (await serviceOf(signedIn)).status()).toMatchObject({ authenticated: true, account: 'octocat' })
})

it('reports a broken version probe as installed and treats an unreadable check as a failure', async () => {
  const broken = bench({ ghPath: 'C:\\gh.exe', commands: {
    '--version': { throws: new Error('version failed') },
    'auth status --hostname github.com': output(0, 'Logged in to github.com as octocat (oauth_token)'),
  } })
  expect(await (await serviceOf(broken)).status()).toMatchObject({ installed: true, version: null, authenticated: true, account: 'octocat' })

  const failed = bench({ ghPath: 'C:\\gh.exe', commands: {
    '--version': output(0, 'gh version 2.83.2\n'),
    'auth status --hostname github.com': { throws: new Error('auth failed') },
  } })
  expect(await (await serviceOf(failed)).status()).toMatchObject({ installed: true, authenticated: false, message: 'auth failed' })
})

it('installs only when missing, reports installer failures, and restores PATH after success', async () => {
  const present = bench({ ghPath: 'C:\\gh.exe' })
  expect(await (await serviceOf(present)).install()).toMatchObject({ ok: true, output: '' })
  expect(present.spawn).toHaveBeenCalled()

  const unsupported = bench({ ghPath: null })
  const unsupportedResult = await (await serviceOf(unsupported, { platform: 'linux' })).install()
  expect(unsupportedResult.ok).toBe(false)
  expect(unsupportedResult.message).toContain('not available')

  const noInstaller = bench({ ghPath: null, installer: false })
  expect(await (await serviceOf(noInstaller)).install()).toMatchObject({ ok: false, message: 'The installer could not be found: missing winget' })

  let installed = false
  const success = bench({ ghPath: null, commands: { 'install --id GitHub.cli --source winget --accept-source-agreements --accept-package-agreements --silent': output(0, 'installed') } })
  success.resolveExecutable.mockImplementation(async (name: string) => {
    if (name === 'winget') return 'winget.exe'
    if (name === 'gh' && installed) return 'C:\\Program Files\\GitHub CLI\\gh.exe'
    throw new Error(`missing ${name}`)
  })
  success.spawn.mockImplementation((_spec: { argv: readonly string[] }) => {
    installed = true
    return handle(output(0, 'installed'))
  })
  const prependPath = vi.fn()
  expect(await (await serviceOf(success, { prependPath })).install()).toMatchObject({ ok: true, output: 'installed' })
  expect(prependPath).toHaveBeenCalledWith('C:\\Program Files\\GitHub CLI')
})

it('opens a platform sign-in terminal and reports failures without losing the command', async () => {
  const ok = bench({ ghPath: 'C:\\gh.exe' })
  expect(await (await serviceOf(ok)).openLoginTerminal()).toMatchObject({ opened: true, message: null })
  expect(ok.spawn).toHaveBeenCalled()

  const missing = bench({ ghPath: null })
  expect(await (await serviceOf(missing)).openLoginTerminal()).toMatchObject({
    opened: false, command: '"gh" auth login --hostname github.com --git-protocol https --web',
  })

  const failed = bench({ ghPath: 'C:\\gh.exe' })
  failed.spawn.mockImplementation(() => { throw new Error('terminal unavailable') })
  expect(await (await serviceOf(failed)).openLoginTerminal()).toMatchObject({ opened: false, message: 'terminal unavailable' })
})

it('serves the three routes with JSON and rejects unsupported methods', async () => {
  const b = bench({ ghPath: 'C:\\gh.exe', commands: {
    '--version': output(0, 'gh version 2.83.2\n'),
    'auth status --hostname github.com': output(0, 'Logged in to github.com account octocat (keyring)\n'),
  } })
  await serviceOf(b)
  const status = b.routes.get('/github-cli/status')
  expect(status).toBeDefined()
  const writeHead = vi.fn()
  const end = vi.fn()
  const res = {
    writeHead,
    end,
  } as unknown as ServerResponse
  await status?.handler({ method: 'GET' } as IncomingMessage, res)
  expect(end).toHaveBeenCalledWith(expect.stringContaining('"authenticated":true'))

  const post = b.routes.get('/github-cli/install')
  await post?.handler({ method: 'DELETE' } as IncomingMessage, res)
  expect(writeHead).toHaveBeenCalledWith(405, { allow: 'GET, POST' })
})
