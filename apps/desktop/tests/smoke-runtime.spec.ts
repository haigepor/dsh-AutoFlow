/** Packaged runtime HTTP authentication and Office skill probe results. */

import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, dirname, isAbsolute, join, resolve } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import WebServer from '@deepseek-ai/dsh-host-webserver'
import * as Connection from '@deepseek-ai/dsh-client-connection'
import * as DesktopAuthentication from '@deepseek-ai/dsh-host-authentication-desktop'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { assertOfficeSkillsLoadable, smokeDesktopRuntime, smokeOfficeOperations } from '../scripts/smoke-runtime.ts'
import { runtimeFixture } from './runtime-fixture.ts'

const boundary = vi.hoisted(() => ({
  start: vi.fn<() => Promise<{ url: string; injections: []; authenticationCookie: string }>>(),
  stop: vi.fn(async () => {}),
  run: vi.fn<(_executable: string, _args: string[], _options: { cwd?: string }) => Promise<{ stdout: string; stderr: string }>>(),
}))
vi.mock('../src/host-process.ts', () => ({
  DesktopHostProcess: class {
    start = boundary.start
    stop = boundary.stop
  },
}))
vi.mock('node:child_process', async (importOriginal) => {
  const { promisify } = await import('node:util')
  return { ...await importOriginal<typeof import('node:child_process')>(),
    execFile: Object.assign(vi.fn(), { [promisify.custom]: boundary.run }) }
})
afterEach(() => {
  boundary.start.mockReset()
  boundary.stop.mockClear()
  boundary.run.mockReset()
  vi.restoreAllMocks()
})

const loadedSkills = [
  { name: 'office', bytes: 1317 },
]

it.each(['healthy', 'broken', 'missing'] as const)('uses private authenticated runtime probes and checks the %s redteam preset', async (presetState) => {
  const root = mkdtempSync(join(tmpdir(), 'dsh-smoke-auth-'))
  const ctx = new Context()
  onTestFinished(async () => {
    await ctx.fiber.dispose()
    if (!isAbsolute(root) || dirname(root) !== resolve(tmpdir()) || !basename(root).startsWith('dsh-smoke-auth-')) {
      throw new Error(`refusing unexpected fixture cleanup path: ${root}`)
    }
    await rm(root, { recursive: true, force: true })
  })
  const runtime = runtimeFixture(join(root, 'payload'))
  const resources = join(root, 'runtime')
  const primary = join(resources, 'primary-runtime')
  mkdirSync(primary, { recursive: true })
  writeFileSync(join(primary, 'runtime.json'), JSON.stringify({
    desktopVersion: '1.0.0', platform: process.platform, arch: process.arch,
    python: '3.12.0', pythonPackages: {},
  }))
  const secret = Buffer.alloc(32, 7).toString('base64url')
  const cookie = `dsh-desktop-session=${secret}`
  await ctx.plugin(WebServer, { host: '127.0.0.1', port: 0 }).await()
  await ctx.plugin(Connection).await()
  await ctx.plugin(DesktopAuthentication, { readSecret: () => secret }).await()
  const requests: { path: string | undefined; cookie: string | undefined }[] = []
  ctx.on('webserver/request', async (request, _response, next) => {
    requests.push({ path: request.url, cookie: request.headers.cookie })
    await next()
  })
  ctx.effect(() => ctx.webServer.registerFallback({
    handler(request, response) {
      const path = request.url
      if (path === '/') response.end('<html>packaged fixture</html>')
      else if (path === '/desktop-smoke') response.end('plugin route ready')
      else if (path === '/desktop-smoke-install') response.end('{}')
      else if (path === '/desktop-smoke-installed') response.end('installed plugin ready')
      else if (path === '/desktop-smoke-skills') response.end(JSON.stringify(loadedSkills))
      else if (path === '/desktop-smoke-presets') response.end(JSON.stringify(presetState === 'missing' ? []
        : [{ id: 'redteam', ...(presetState === 'broken' ? { broken: 'persona: Invalid or unexpected token' } : {}) }]))
      else if (path?.endsWith('/to-pdf')) response.end('%PDF-1.7\nfixture\n%%EOF')
      else if (path?.endsWith('/render-images')) response.end('["89504e470d0a1a0a"]')
      else if (path?.startsWith('/desktop-smoke-office/')) response.end(Buffer.from('504b0304', 'hex'))
      else response.writeHead(404).end()
    },
  }))
  boundary.start.mockResolvedValue({ url: ctx.webServer.getOrigin(), injections: [], authenticationCookie: cookie })
  let smokeHome: string | undefined
  // Only package-manager and Office subprocess work is substituted; HTTP admission is real.
  boundary.run.mockImplementation(async (_executable, args, options) => {
    if (options.cwd === undefined) {
      const home = args.at(-1)!
      for (const extension of ['docx', 'xlsx', 'pptx']) writeFileSync(join(home, `input.${extension}`), 'fixture')
    } else {
      const home = options.cwd
      smokeHome = home
      const installed = join(home, 'profiles', 'desktop', 'node_modules', 'desktop-installed-smoke-plugin')
      if (args.includes('add')) cpSync(join(home, 'desktop-installed-smoke-plugin'), installed, { recursive: true })
      else {
        if (!args.includes('remove') || !isAbsolute(home) || dirname(home) !== resolve(tmpdir())
          || !basename(home).startsWith('dsh-desktop-smoke-')) throw new Error('unexpected package-manager fixture operation')
        expect(readFileSync(join(installed, 'index.js'), 'utf8')).toContain('installed plugin ready')
        rmSync(installed, { recursive: true })
      }
    }
    return { stdout: '', stderr: '' }
  })
  vi.spyOn(console, 'log').mockImplementation(() => {})
  const smoke = smokeDesktopRuntime(join(root, 'payload'), process.execPath, runtime, {}, resources)
  if (presetState !== 'healthy') {
    await expect(smoke).rejects.toThrow(`desktop runtime: redteam preset is not loadable: ${presetState === 'broken' ? 'persona: Invalid or unexpected token' : 'missing declaration'}`)
    expect(requests.at(-1)?.path).toBe('/desktop-smoke-presets')
    expect(requests.every(request => request.cookie === cookie)).toBe(true)
    expect(boundary.stop).toHaveBeenCalledOnce()
    expect(existsSync(smokeHome!)).toBe(false)
    return
  }
  await smoke
  expect(requests.map(request => request.path)).toEqual([
    '/', '/desktop-smoke', '/desktop-smoke-install', '/desktop-smoke-installed', '/desktop-smoke-skills', '/desktop-smoke-presets',
    '/desktop-smoke-office/docx/to-pdf', '/desktop-smoke-office/xlsx/to-pdf', '/desktop-smoke-office/pptx/to-pdf',
    '/desktop-smoke-office/docx/render-images', '/desktop-smoke-office/docx/to-odt',
    '/desktop-smoke-office/xlsx/render-images', '/desktop-smoke-office/xlsx/to-ods', '/desktop-smoke-office/xlsx/recalculate',
    '/desktop-smoke-office/pptx/render-images', '/desktop-smoke-office/pptx/to-odp',
  ])
  expect(requests.every(request => request.cookie === cookie)).toBe(true)
  expect(boundary.stop).toHaveBeenCalledOnce()
  expect(smokeHome).toBeDefined()
  expect(existsSync(smokeHome!)).toBe(false)
})

describe('assertOfficeSkillsLoadable', () => {
  it('accepts the office skill with a nonempty body and no path', () => {
    expect(() => { assertOfficeSkillsLoadable(loadedSkills) }).not.toThrow()
  })

  it('rejects an empty office skill and reports every result', () => {
    const results = [...loadedSkills.map(skill => ({ ...skill, bytes: 0 })), { name: 'other', bytes: 10 }]
    expect(() => { assertOfficeSkillsLoadable(results) }).toThrow(
      `desktop runtime: packaged Office skills are not loadable: ${JSON.stringify(results)}`,
    )
  })

  it('rejects results missing the office skill', () => {
    const results = [{ name: 'office-docx', bytes: 4543 }]
    expect(() => { assertOfficeSkillsLoadable(results) }).toThrow(
      `desktop runtime: packaged Office skills are not loadable: ${JSON.stringify(results)}`,
    )
  })

  it('ignores empty results for skills other than office', () => {
    expect(() => { assertOfficeSkillsLoadable([...loadedSkills, { name: 'other', bytes: 0 }]) }).not.toThrow()
  })
})

it.each([
  { name: 'valid Office outputs', broken: false },
  { name: 'XLSX render and ODS output failures', broken: true },
])('checks every Office operation with $name', async ({ broken }) => {
  const paths: string[] = []
  const server = createServer((request, response) => {
    const path = request.url ?? ''
    paths.push(path)
    if (broken && path === '/desktop-smoke-office/xlsx/render-images') {
      response.statusCode = 500
      response.end('LibreOffice image rendering timed out')
    } else if (broken && path === '/desktop-smoke-office/xlsx/to-ods') {
      response.end('invalid ODS output')
    } else if (path.endsWith('/to-pdf')) {
      response.end('%PDF-1.7\n%%EOF\n')
    } else if (path.endsWith('/render-images')) {
      response.end('["89504e470d0a1a0a"]')
    } else {
      response.end(Buffer.from('504b0304', 'hex'))
    }
  })
  try {
    const listening = once(server, 'listening')
    server.listen(0, '127.0.0.1')
    await listening
    const address = server.address()
    if (address === null || typeof address === 'string') throw new Error('Office fixture requires a TCP listener')
    const smoke = smokeOfficeOperations(`http://127.0.0.1:${address.port}`, '', 5_000)
    if (broken) {
      const renderFailure: unknown = expect.stringContaining('Office xlsx/render-images failed')
      const engineTimeout: unknown = expect.stringContaining('LibreOffice image rendering timed out')
      const conversionFailure: unknown = expect.stringContaining('Office xlsx/to-ods failed')
      await expect(smoke).rejects.toMatchObject({
        name: 'AggregateError',
        errors: [
          { message: renderFailure, cause: { message: engineTimeout } },
          { message: conversionFailure, cause: { message: 'invalid Office ZIP signature' } },
        ],
      })
    } else {
      await expect(smoke).resolves.toBeUndefined()
    }
    expect(paths).toEqual([
      '/desktop-smoke-office/docx/to-pdf',
      '/desktop-smoke-office/xlsx/to-pdf',
      '/desktop-smoke-office/pptx/to-pdf',
      '/desktop-smoke-office/docx/render-images',
      '/desktop-smoke-office/docx/to-odt',
      '/desktop-smoke-office/xlsx/render-images',
      '/desktop-smoke-office/xlsx/to-ods',
      '/desktop-smoke-office/xlsx/recalculate',
      '/desktop-smoke-office/pptx/render-images',
      '/desktop-smoke-office/pptx/to-odp',
    ])
  } finally {
    await new Promise<void>((resolve, reject) => {
      server.close((error) => { if (error) reject(error); else resolve() })
    })
  }
})

it.each([
  { name: 'recovers an explicit timeout when the new output is valid', retry: true, firstStatus: 504, secondStatus: 200, secondBody: 'zip', expectedCalls: 2, failure: '' },
  { name: 'still rejects an invalid output after recovery', retry: true, firstStatus: 504, secondStatus: 200, secondBody: 'invalid', expectedCalls: 2, failure: 'invalid Office ZIP signature' },
  { name: 'fails the pass when the recovery attempt times out', retry: true, firstStatus: 504, secondStatus: 504, secondBody: 'timeout', expectedCalls: 2, failure: 'HTTP 504 timeout' },
  { name: 'keeps a timeout outside the recovery lane fatal', retry: false, firstStatus: 504, secondStatus: 200, secondBody: 'zip', expectedCalls: 1, failure: 'HTTP 504 LibreOffice conversion timed out.' },
  { name: 'never retries a different server failure with timeout-like text', retry: true, firstStatus: 500, secondStatus: 200, secondBody: 'zip', expectedCalls: 1, failure: 'HTTP 500 LibreOffice conversion timed out.' },
  { name: 'fails another operation once the pass has used its recovery attempt', retry: true, firstStatus: 504, secondStatus: 200, secondBody: 'zip', expectedCalls: 2, failure: 'HTTP 504 later timeout', laterTimeout: true },
])('$name', async ({ retry, firstStatus, secondStatus, secondBody, expectedCalls, failure, laterTimeout }) => {
  let recalculateCalls = 0
  let odpCalls = 0
  const server = createServer((request, response) => {
    const path = request.url ?? ''
    if (path === '/desktop-smoke-office/xlsx/recalculate') {
      if (++recalculateCalls === 1) {
        response.statusCode = firstStatus
        response.end('LibreOffice conversion timed out.')
      } else {
        response.statusCode = secondStatus
        response.end(secondBody === 'zip' ? Buffer.from('504b0304', 'hex') : secondBody)
      }
    } else if (laterTimeout && path === '/desktop-smoke-office/pptx/to-odp' && ++odpCalls === 1) {
      response.statusCode = 504
      response.end('later timeout')
    } else if (path.endsWith('/to-pdf')) {
      response.end('%PDF-1.7\n%%EOF\n')
    } else if (path.endsWith('/render-images')) {
      response.end('["89504e470d0a1a0a"]')
    } else {
      response.end(Buffer.from('504b0304', 'hex'))
    }
  })
  try {
    const listening = once(server, 'listening')
    server.listen(0, '127.0.0.1')
    await listening
    const address = server.address()
    if (address === null || typeof address === 'string') throw new Error('Office fixture requires a TCP listener')
    const smoke = smokeOfficeOperations(`http://127.0.0.1:${address.port}`, '', 5_000, retry)
    if (failure) {
      const operationFailure: unknown = expect.stringContaining(laterTimeout ? 'Office pptx/to-odp failed' : 'Office xlsx/recalculate failed')
      await expect(smoke).rejects.toMatchObject({
        name: 'AggregateError',
        errors: [{ message: operationFailure, cause: { message: failure } }],
      })
    } else {
      await expect(smoke).resolves.toBeUndefined()
    }
    expect(recalculateCalls).toBe(expectedCalls)
  } finally {
    await new Promise<void>((resolve, reject) => {
      server.close((error) => { if (error) reject(error); else resolve() })
    })
  }
})
