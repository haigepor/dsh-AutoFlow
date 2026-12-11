/**
 * Experimental GitHub CLI setup: reports whether `gh` is installed and signed in,
 * installs it through the platform package manager, and opens the official
 * terminal sign-in flow for the change requests panel.
 */

import { existsSync } from 'node:fs'
import { chmod, mkdtemp, writeFile } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { delimiter, dirname, join } from 'node:path'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { Service, type Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-host-webserver'
import type {} from '@deepseek-ai/dsh-subprocess'
import {
  firstLine, ghCandidates, installCommand, loginCommand, loginScript, parseGhAccount, parseGhVersion,
  platformOf, terminalLaunch,
} from './commands.ts'
import type {
  GitHubCliInstallResult, GitHubCliLoginResult, GitHubCliPlatform, GitHubCliStatus,
} from './types.ts'

export type * from './types.ts'

declare module '@deepseek-ai/cordis' {
  interface Context {
    /** Experimental GitHub CLI setup service. */
    githubCli: GitHubCli
  }
}

/** The official installation guide linked from every platform without automatic installation. */
const DOCS_URL = 'https://github.com/cli/cli#installation'
/** Bound for one captured output stream of an installation command. */
const INSTALL_OUTPUT_BYTES = 256 * 1024
/** Bound for one captured output stream of a `gh` probe. */
const PROBE_OUTPUT_BYTES = 64 * 1024
/** Deadline for one `gh` probe. */
const PROBE_TIMEOUT_MS = 10_000
/** Deadline for one automatic installation command. */
const INSTALL_TIMEOUT_MS = 10 * 60 * 1000
/** Grace period for a probe or installation child. */
const COMMAND_GRACE_MS = 5_000

/** Test and host overrides that do not change the public route contract. */
export interface GitHubCliOptions {
  /** Operating-system family; defaults to the running process. */
  readonly platform?: GitHubCliPlatform
  /** File existence check used for known `gh` locations. */
  readonly exists?: (path: string) => boolean
  /** Add one directory to the Host process `PATH`. */
  readonly prependPath?: (directory: string) => void
}

/** One command's exit code and captured text. */
interface CommandResult {
  readonly exitCode: number | null
  readonly stdout: string
  readonly stderr: string
}

/** Read the first line of an error, or its string form. */
function messageOf(error: unknown): string {
  return error instanceof Error ? firstLine(error.message) ?? error.message : String(error)
}

/**
 * Serves the GitHub CLI setup routes and performs their Host-side operations.
 */
export default class GitHubCli extends Service<GitHubCli> {
  static inject = ['subprocess']

  private readonly platform: GitHubCliPlatform
  private readonly exists: (path: string) => boolean
  private readonly prependPath: (directory: string) => void

  /** @param ctx - Host plugin context. @param options - test and host overrides. */
  constructor(ctx: Context, options: GitHubCliOptions = {}) {
    super(ctx, 'githubCli')
    this.platform = options.platform ?? platformOf(process.platform)
    this.exists = options.exists ?? existsSync
    this.prependPath = options.prependPath ?? ((directory) => {
      const current = process.env.PATH ?? ''
      if (current.split(delimiter).includes(directory)) return
      process.env.PATH = `${directory}${delimiter}${current}`
    })
    ctx.inject(['webServer'], (scope) => {
      scope.effect(() => {
        const webServer = scope.get('webServer')
        if (webServer === undefined) return () => {}
        const disposers = [
          webServer.register({ kind: 'exact', path: '/github-cli/status', handler: (req, res) => this.route(req, res, () => this.status()) }),
          webServer.register({ kind: 'exact', path: '/github-cli/install', handler: (req, res) => this.route(req, res, () => this.install()) }),
          webServer.register({ kind: 'exact', path: '/github-cli/login', handler: (req, res) => this.route(req, res, () => this.openLoginTerminal()) }),
        ]
        return () => { for (const dispose of disposers) dispose() }
      }, 'github-cli: setup routes')
    })
  }

  /**
   * Read the current GitHub CLI and sign-in state.
   * @returns the status the details page renders.
   */
  async status(): Promise<GitHubCliStatus> {
    const path = await this.resolveGh()
    const signInCommand = loginCommandFor(path)
    if (path === null) {
      return {
        platform: this.platform, installed: false, version: null, path: null,
        authenticated: false, account: null, message: null,
        installable: installCommand(this.platform) !== null, loginCommand: signInCommand, docsUrl: DOCS_URL,
      }
    }
    let version: string | null = null
    try {
      version = parseGhVersion((await this.run([path, '--version'], PROBE_TIMEOUT_MS, PROBE_OUTPUT_BYTES)).stdout)
    } catch (_unreadable) {
      // A resolved executable that cannot report a version is still worth showing as installed.
    }
    let auth: CommandResult
    try {
      auth = await this.run([path, 'auth', 'status', '--hostname', 'github.com'], PROBE_TIMEOUT_MS, PROBE_OUTPUT_BYTES)
    } catch (error) {
      return {
        platform: this.platform, installed: true, version, path,
        authenticated: false, account: null, message: messageOf(error),
        installable: false, loginCommand: signInCommand, docsUrl: DOCS_URL,
      }
    }
    const authenticated = auth.exitCode === 0
    return {
      platform: this.platform, installed: true, version, path,
      authenticated,
      account: authenticated ? parseGhAccount(`${auth.stdout}\n${auth.stderr}`) : null,
      message: authenticated ? null : firstLine(auth.stderr) ?? firstLine(auth.stdout) ?? 'GitHub CLI is not signed in to github.com',
      installable: false, loginCommand: signInCommand, docsUrl: DOCS_URL,
    }
  }

  /**
   * Install GitHub CLI when this platform has an automatic installer.
   * @returns the installer output and the refreshed status.
   */
  async install(): Promise<GitHubCliInstallResult> {
    const current = await this.status()
    if (current.installed) return { ok: true, status: current, output: '', message: null }
    const spec = installCommand(this.platform)
    if (spec === null) {
      return { ok: false, status: current, output: '', message: 'Automatic installation is not available on this platform' }
    }
    let executable: string
    try {
      executable = await this.ctx.subprocess.resolveExecutable(spec.argv[0] ?? '')
    } catch (error) {
      return { ok: false, status: current, output: '', message: `The installer could not be found: ${messageOf(error)}` }
    }
    try {
      const result = await this.run(
        [executable, ...spec.argv.slice(1)],
        INSTALL_TIMEOUT_MS,
        INSTALL_OUTPUT_BYTES,
        spec.cwd,
      )
      const found = await this.resolveGh()
      if (found !== null) this.prependPath(dirname(found))
      const status = await this.status()
      const output = [result.stdout, result.stderr].filter(text => text !== '').join('\n')
      const ok = result.exitCode === 0 && status.installed
      return {
        ok, status, output,
        message: ok ? null : firstLine(result.stderr) ?? firstLine(result.stdout) ?? `The installer exited with code ${String(result.exitCode)}`,
      }
    } catch (error) {
      return { ok: false, status: await this.status(), output: '', message: messageOf(error) }
    }
  }

  /**
   * Open a visible terminal running the official interactive sign-in command.
   * @returns whether a terminal opened and the command it runs.
   */
  async openLoginTerminal(): Promise<GitHubCliLoginResult> {
    const path = await this.resolveGh()
    const command = loginCommandFor(path)
    if (path === null) return { opened: false, command, message: 'GitHub CLI is not installed' }
    const script = loginScript(this.platform, path)
    if (script === null) return { opened: false, command, message: 'Open a terminal and run the command' }
    try {
      const directory = await mkdtemp(join(tmpdir(), 'dsh-github-login-'))
      const file = join(directory, script.filename)
      await writeFile(file, script.content, { encoding: 'utf8', mode: script.mode })
      if (script.mode !== undefined) await chmod(file, script.mode)
      const argv = terminalLaunch(this.platform, file)
      if (argv === null) return { opened: false, command, message: 'Open a terminal and run the command' }
      const handle = this.ctx.subprocess.spawn({
        argv,
        cwd: homedir(),
        stdio: { stdin: 'ignore', stdout: { maxBytes: 4096 }, stderr: { maxBytes: 4096 } },
        graceMs: COMMAND_GRACE_MS,
      })
      void handle.done.catch(() => { /* the terminal window owns the sign-in result */ })
      return { opened: true, command, message: null }
    } catch (error) {
      return { opened: false, command, message: messageOf(error) }
    }
  }

  /** Answer one route with JSON, or with a readable error body. */
  private async route<T>(
    req: IncomingMessage,
    res: ServerResponse,
    run: () => Promise<T>,
  ): Promise<void> {
    if (req.method !== 'GET' && req.method !== 'POST') {
      res.writeHead(405, { allow: 'GET, POST' })
      res.end()
      return
    }
    try {
      const body = await run()
      res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' })
      res.end(JSON.stringify(body))
    } catch (error) {
      res.writeHead(500, { 'content-type': 'application/json; charset=utf-8' })
      res.end(JSON.stringify({ message: messageOf(error) }))
    }
  }

  /** Resolve `gh` from PATH, then from the platform's known install locations. */
  private async resolveGh(): Promise<string | null> {
    try {
      return await this.ctx.subprocess.resolveExecutable('gh')
    } catch (_missing) {
      return ghCandidates(this.platform).find(candidate => this.exists(candidate)) ?? null
    }
  }

  /** Run one command with bounded, collected output. */
  private async run(
    argv: readonly string[],
    timeoutMs: number,
    maxBytes: number,
    cwd: string = homedir(),
  ): Promise<CommandResult> {
    const controller = new AbortController()
    const timer = setTimeout(() => { controller.abort(new Error(`command timed out after ${timeoutMs}ms`)) }, timeoutMs)
    try {
      const handle = this.ctx.subprocess.spawn({
        argv,
        cwd,
        stdio: {
          stdin: 'ignore',
          stdout: { maxBytes },
          stderr: { maxBytes },
        },
        graceMs: COMMAND_GRACE_MS,
        signal: controller.signal,
      })
      const outcome = await handle.done
      return {
        exitCode: outcome.exitCode,
        stdout: handle.collected.stdout?.readFrom(0).text ?? '',
        stderr: handle.collected.stderr?.readFrom(0).text ?? '',
      }
    } finally {
      clearTimeout(timer)
    }
  }
}

/** Build a login command with the resolved path, or the bare name while missing. */
function loginCommandFor(path: string | null): string {
  return loginCommand(path ?? 'gh')
}
