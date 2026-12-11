/** Pure command and output helpers for the GitHub CLI setup plugin. */

import { homedir } from 'node:os'
import { join } from 'node:path'
import type { GitHubCliPlatform } from './types.ts'

/** One executable invocation built by a platform-specific installation rule. */
export interface CommandSpec {
  /** Executable followed by its arguments. */
  readonly argv: readonly string[]
  /** Working directory for the invocation. */
  readonly cwd: string
}

/** A temporary login script and the file mode it needs. */
export interface LoginScript {
  /** File name under the temporary directory. */
  readonly filename: string
  /** Script contents. */
  readonly content: string
  /** POSIX mode; omitted on Windows. */
  readonly mode?: number
}

/**
 * Map Node's platform names to the plugin's closed vocabulary.
 * @param value - Node's platform name.
 * @returns the closed platform family.
 */
export function platformOf(value: NodeJS.Platform): GitHubCliPlatform {
  switch (value) {
    case 'win32': return 'win32'
    case 'darwin': return 'darwin'
    case 'linux': return 'linux'
    default: return 'other'
  }
}

/**
 * Build the automatic installation command.
 * @param platform - Host platform family.
 * @returns the command, or null when this platform has none.
 */
export function installCommand(platform: GitHubCliPlatform): CommandSpec | null {
  switch (platform) {
    case 'win32':
      return {
        argv: [
          'winget', 'install', '--id', 'GitHub.cli', '--source', 'winget',
          '--accept-source-agreements', '--accept-package-agreements', '--silent',
        ],
        cwd: homedir(),
      }
    case 'darwin':
      return { argv: ['brew', 'install', 'gh'], cwd: homedir() }
    case 'linux':
    case 'other':
      return null
  }
}

/**
 * List known `gh` locations to try after a PATH lookup misses.
 * @param platform - Host platform family.
 * @returns candidate executable paths.
 */
export function ghCandidates(platform: GitHubCliPlatform): readonly string[] {
  switch (platform) {
    case 'win32': {
      const local = process.env.LOCALAPPDATA ?? join(homedir(), 'AppData', 'Local')
      return [
        join(process.env.ProgramFiles ?? 'C:\\Program Files', 'GitHub CLI', 'gh.exe'),
        join(local, 'Programs', 'GitHub CLI', 'gh.exe'),
        join(local, 'GitHubCLI', 'gh.exe'),
      ]
    }
    case 'darwin':
      return ['/opt/homebrew/bin/gh', '/usr/local/bin/gh']
    case 'linux':
      return ['/usr/bin/gh', '/usr/local/bin/gh']
    case 'other':
      return []
  }
}

/**
 * Build the official interactive sign-in command for one executable.
 * @param ghPath - resolved `gh` executable.
 * @returns the command.
 */
export function loginCommand(ghPath: string): string {
  return `"${ghPath}" auth login --hostname github.com --git-protocol https --web`
}

/**
 * Build a temporary script that keeps a terminal open around the sign-in command.
 * @param platform - Host platform family.
 * @param ghPath - resolved `gh` executable.
 * @returns the script, or null on an unsupported platform.
 */
export function loginScript(platform: GitHubCliPlatform, ghPath: string): LoginScript | null {
  const command = loginCommand(ghPath)
  switch (platform) {
    case 'win32':
      return {
        filename: 'dsh-github-login.cmd',
        content: `@echo off\r\nchcp 65001 >nul\r\n${command}\r\npause\r\n`,
      }
    case 'darwin':
      return { filename: 'dsh-github-login.command', content: `#!/bin/zsh\n${command}\n`, mode: 0o700 }
    case 'linux':
      return { filename: 'dsh-github-login.sh', content: `#!/bin/sh\n${command}\n`, mode: 0o700 }
    case 'other':
      return null
  }
}

/**
 * Build the argv that opens a terminal running one script.
 * @param platform - Host platform family.
 * @param script - absolute script path.
 * @returns the launch argv, or null on an unsupported platform.
 */
export function terminalLaunch(platform: GitHubCliPlatform, script: string): readonly string[] | null {
  switch (platform) {
    case 'win32': return ['cmd.exe', '/d', '/s', '/c', `start "" "${script}"`]
    case 'darwin': return ['open', script]
    case 'linux': return ['x-terminal-emulator', '-e', 'bash', script]
    case 'other': return null
  }
}

/**
 * Read the first reported GitHub CLI version.
 * @param output - `gh --version` output.
 * @returns the version, or null.
 */
export function parseGhVersion(output: string): string | null {
  return /^gh version (\S+)/mu.exec(output)?.[1] ?? null
}

/**
 * Read the account login from `gh auth status` output.
 * @param output - combined `gh auth status` output.
 * @returns the login, or null.
 */
export function parseGhAccount(output: string): string | null {
  return /Logged in to \S+ (?:account|as) (\S+)/u.exec(output)?.[1] ?? null
}

/**
 * Read the first non-empty line for a compact Host diagnostic.
 * @param text - command output.
 * @returns the first non-empty trimmed line, or null.
 */
export function firstLine(text: string): string | null {
  return text.split(/\r?\n/u).map(line => line.trim()).find(line => line !== '') ?? null
}
