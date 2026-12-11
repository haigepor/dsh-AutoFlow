/** Pure command selection and output parsing for the GitHub CLI setup plugin. */
import { expect, it } from 'vitest'
import {
  firstLine, ghCandidates, installCommand, loginCommand, loginScript, parseGhAccount, parseGhVersion,
  platformOf, terminalLaunch,
} from '../src/commands.ts'

it('maps platform names and builds the supported installation commands', () => {
  expect(['win32', 'darwin', 'linux', 'freebsd'].map(platform => platformOf(platform as NodeJS.Platform)))
    .toEqual(['win32', 'darwin', 'linux', 'other'])
  expect(installCommand('win32')?.argv.slice(0, 4)).toEqual(['winget', 'install', '--id', 'GitHub.cli'])
  expect(installCommand('darwin')?.argv).toEqual(['brew', 'install', 'gh'])
  expect(installCommand('linux')).toBeNull()
  expect(installCommand('other')).toBeNull()
})

it('lists known executable locations and builds the sign-in script for each platform', () => {
  expect(ghCandidates('win32').every(path => path.endsWith('gh.exe'))).toBe(true)
  expect(ghCandidates('darwin')).toContain('/opt/homebrew/bin/gh')
  expect(ghCandidates('linux')).toContain('/usr/bin/gh')
  expect(ghCandidates('other')).toEqual([])
  const command = loginCommand('/tmp/gh')
  expect(command).toContain('auth login --hostname github.com')
  expect(loginScript('win32', '/tmp/gh')?.content).toContain('pause')
  expect(loginScript('darwin', '/tmp/gh')).toMatchObject({ filename: 'dsh-github-login.command', mode: 0o700 })
  expect(loginScript('linux', '/tmp/gh')).toMatchObject({ filename: 'dsh-github-login.sh', mode: 0o700 })
  expect(loginScript('other', '/tmp/gh')).toBeNull()
  expect(terminalLaunch('win32', '/tmp/login.cmd')?.[0]).toBe('cmd.exe')
  expect(terminalLaunch('darwin', '/tmp/login.command')).toEqual(['open', '/tmp/login.command'])
  expect(terminalLaunch('linux', '/tmp/login.sh')).toEqual(['x-terminal-emulator', '-e', 'bash', '/tmp/login.sh'])
  expect(terminalLaunch('other', '/tmp/login')).toBeNull()
})

it('reads versions, accounts, and compact diagnostics', () => {
  expect(parseGhVersion('gh version 2.83.2 (2026-01-01)\n')).toBe('2.83.2')
  expect(parseGhVersion('not gh')).toBeNull()
  expect(parseGhAccount('github.com\n  ✓ Logged in to github.com account octocat (keyring)\n')).toBe('octocat')
  expect(parseGhAccount('  ✓ Logged in to github.com as hubot (oauth_token)')).toBe('hubot')
  expect(parseGhAccount('nothing')).toBeNull()
  expect(firstLine('\n  first\nsecond')).toBe('first')
  expect(firstLine('\n\n')).toBeNull()
})
