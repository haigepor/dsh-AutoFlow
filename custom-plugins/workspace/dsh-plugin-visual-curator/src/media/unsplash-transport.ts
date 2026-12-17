/** Account-isolated curl transport discovers the website client version without sharing account cookies. */
import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { addAbortListener } from 'node:events'
import { lookup } from 'node:dns/promises'
import type { LookupAddress } from 'node:dns'
import { mkdtemp, readFile, writeFile, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, dirname, basename, resolve } from 'node:path'
import { setImmediate } from 'node:timers/promises'
import * as z from 'zod'
import { isPublicAddress, type RequestBounds } from './network.ts'
import { MediaError, invalidInput } from './errors.ts'
import { normalizeCookie, type UnsplashTransport } from './unsplash.ts'

const origin = 'https://unsplash.com'
const visualSearchS3Origin = 'https://searched-images.s3.us-west-2.amazonaws.com'
const environmentNames = new Set(['PATH', 'SYSTEMROOT', 'WINDIR', 'TEMP', 'TMP', 'USERPROFILE', 'APPDATA', 'LOCALAPPDATA', 'HTTPS_PROXY', 'HTTP_PROXY', 'ALL_PROXY', 'NO_PROXY', 'SSL_CERT_FILE', 'SSL_CERT_DIR', 'CURL_CA_BUNDLE', 'LANG', 'LC_ALL'])
const quote = (value: string) => `"${value.replaceAll('\\', '\\\\').replaceAll('"', '\\"')}"`
const failed = (code = 'source-network-failed', retryable = false, detail?: string) => new MediaError(code, 'gallery', retryable,
  detail ? `Unable to read the Unsplash gallery. ${detail}` : 'Unable to read the Unsplash gallery.', 'Check the account session and connection, then retry.')

const staticRoutes = new Set(['/napi/search/by_image/upload', '/napi/search/by_image', '/napi/search/photos', '/napi/me/bookmarks', '/napi/me'])
const dynamicRoutes = [
  [/^\/napi\/search\/by_image\/[A-Za-z0-9_-]+$/, '/napi/search/by_image/:id'],
  [/^\/napi\/photos\/[A-Za-z0-9_-]+\/related$/, '/napi/photos/:id/related'],
  [/^\/napi\/photos\/[A-Za-z0-9_-]+\/download$/, '/napi/photos/:id/download'],
  [/^\/napi\/photos\/[A-Za-z0-9_-]+$/, '/napi/photos/:id'],
  [/^\/napi\/users\/[A-Za-z0-9_-]+\/collections$/, '/napi/users/:username/collections'],
  [/^\/napi\/collections\/[A-Za-z0-9_-]+\/photos$/, '/napi/collections/:id/photos'],
] as const

function safeRouteLabel(url: URL): string {
  if (url.origin === visualSearchS3Origin) return 's3:visual-search-upload'
  if (url.origin !== origin) return 'unsplash:other'
  if (staticRoutes.has(url.pathname)) return url.pathname
  return dynamicRoutes.find(([pattern]) => pattern.test(url.pathname))?.[1] ?? 'unsplash:other'
}

function safeContentType(raw: string | undefined): string {
  const mime = raw?.split(';', 1)[0]?.trim().toLowerCase() ?? ''
  return /^[a-z0-9.+-]+\/[a-z0-9.+-]+$/.test(mime) && mime.length <= 100 ? mime : 'unknown'
}

function protocolResponseError(method: 'GET' | 'POST', url: URL, response: { status: number; headers: Record<string, string> }): MediaError {
  const detail = `${method} ${safeRouteLabel(url)} -> HTTP ${response.status} (${safeContentType(response.headers['content-type'])})`
  return failed('source-protocol-error', false, detail)
}
const unavailableClientVersion = () => new MediaError('source-protocol-error', 'gallery', false, 'The Unsplash website client version could not be read.', 'Reconnect the gallery; if the website format changed, update the Visual Curator plugin.')
const challengeSchema = z.object({ challenge: z.object({ id: z.string().min(1).max(256), randomData: z.string().min(1).max(4096), difficulty: z.number().int().min(1).max(8) }) })

interface CurlReadOptions {
  allowedOrigin?: string
  method?: 'GET' | 'POST'
  useCookies?: boolean
  extraHeaders?: readonly string[]
  dataBinaryPath?: string
  formStrings?: readonly string[]
  formFiles?: readonly string[]
  retryAttempts?: number
}

/** Curl failures retain only the numeric exit status; stderr may contain private URLs. */
export class CurlRequestError extends MediaError {
  /** @param exitCode Process exit status, or null after a signal. @param unavailable The configured executable could not be found. */
  constructor(readonly exitCode: number | null, unavailable = false) {
    const code = unavailable ? 'source-client-unavailable' : exitCode === 28 ? 'source-request-timeout' : exitCode === 5 || exitCode === 6 ? 'source-dns-failed'
      : exitCode !== null && [35, 51, 58, 60, 77, 83, 90, 91].includes(exitCode) ? 'source-tls-failed'
      : exitCode === 18 ? 'source-response-incomplete' : 'source-network-failed'
    const retryable = !unavailable && exitCode !== null && [5, 6, 7, 16, 18, 28, 52, 55, 56, 92, 95, 96].includes(exitCode)
    super(code, 'gallery', retryable, `Unable to read the Unsplash gallery (curl exit ${exitCode ?? 'none'}).`, 'Check the connection and retry; certificate errors require correcting the local trust configuration.')
  }
}

/** Retry only transient, read-only curl failures within the caller's lifetime.
 * @param read One attempt using the indicated validated address index. @param maxRetries Configured extra attempts.
 * @param signal Shared request deadline and cancellation. @returns The first complete response; terminal failures remain failures.
 */
export async function retryCurlRead<T>(read: (attempt: number) => Promise<T>, maxRetries: number, signal: AbortSignal): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    signal.throwIfAborted()
    try { return await read(attempt) }
    catch (error) {
      if (signal.aborted || !(error instanceof CurlRequestError) || !error.retryable || attempt >= maxRetries) throw error
    }
  }
}

/** @param hostname Fixed provider hostname. @param addresses Nonempty public records already checked by the caller. @param offset First candidate for this attempt. @returns curl's pinned address set, retaining native connection fallback and hostname TLS. */
export function curlResolveArgument(hostname: string, addresses: readonly LookupAddress[], offset: number): string {
  const ordered = [...addresses.slice(offset), ...addresses.slice(0, offset)]
  return `${hostname}:443:${ordered.map(item => item.family === 6 ? `[${item.address}]` : item.address).join(',')}`
}

/** @param html Official English homepage HTML. @returns Its unique first-party main script, or a nonretryable protocol failure. */
export function unsplashClientScript(html: string): URL {
  const scripts = [...html.matchAll(/<script\b[^>]*\ssrc\s*=\s*["']([^"']+)["']/gi)]
    .map(match => match[1]!).filter(src => /^(?:https:\/\/unsplash\.com)?\/a\/en-US\/main\.[A-Za-z0-9_-]+\.js$/.test(src))
  if (scripts.length !== 1) throw unavailableClientVersion()
  return new URL(scripts[0]!, origin)
}

/** @param source Official main script containing the client-version header definition. @returns Its unique build revision; ambiguous or changed formats fail without sending an API request. */
export function unsplashClientVersion(source: string): string {
  const versions = [...new Set([...source.matchAll(/["']([a-f0-9]{40})["']/g)].map(match => match[1]!))]
  if (!/["']x-client-version["']/.test(source) || versions.length !== 1) throw unavailableClientVersion()
  return versions[0]!
}

/** Secret values remain in memory and private temporary files, never subprocess arguments or logs. */
export class CurlUnsplashTransport implements UnsplashTransport {
  private cookies: string
  private nextAddress: string | undefined
  private clientVersion: Promise<string> | undefined
  /** @param secret Account Cookie header or Netscape cookie content; absent permits public search. @param options Validated executable, user agent, connection timeout, read retry budget and manual access-check policy. */
  constructor(secret: string | undefined, private readonly options: { curlBinary: string; userAgent: string; connectTimeoutMs: number; maxRetryAttempts: number; stopOnAccessCheck?: boolean }) {
    this.cookies = secret ? normalizeCookie(secret) : ''
  }

  /** @param path Fixed relative napi path selected by the Host adapter. @param params Validated read parameters. @param bounds Shared logical request limits. @returns JSON using the current website version and account-isolated access checks. */
  async request(path: string, params: Readonly<Record<string, string | number>>, bounds: RequestBounds): Promise<unknown> {
    if (!/^\/(?:[A-Za-z0-9_-]+\/)*[A-Za-z0-9_-]+$/.test(path)) throw invalidInput('The Unsplash API path is invalid.')
    const url = new URL(`/napi${path}`, origin)
    for (const [key, value] of Object.entries(params)) url.searchParams.set(key, String(value))
    return this.withUnsplashSession(bounds, async ({ jar, directory, signal, version }) => {
      const response = await this.checkedRead(url, jar, directory, bounds, signal, version)
      if (!/^(application\/json|application\/[A-Za-z0-9.+-]+\+json)(?:;|$)/i.test(response.headers['content-type'] ?? '')) throw protocolResponseError('GET', url, response)
      return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(response.bytes))
    })
  }

  /** @param path Fixed relative napi path selected by the Host adapter. @param body Validated JSON key/value object. @param bounds Shared logical request limits. @returns Parsed JSON response. */
  async postJson(path: string, body: Readonly<Record<string, string>>, bounds: RequestBounds): Promise<unknown> {
    if (!/^\/(?:[A-Za-z0-9_-]+\/)*[A-Za-z0-9_-]+$/.test(path)) throw invalidInput('The Unsplash API path is invalid.')
    const url = new URL(`/napi${path}`, origin)
    return this.withUnsplashSession(bounds, async ({ jar, directory, signal, version }) => {
      const requestPath = join(directory, 'request.json')
      await writeFile(requestPath, JSON.stringify(body), { encoding: 'utf8', mode: 0o600 })
      const response = await this.checkedRead(url, jar, directory, bounds, signal, version, {
        method: 'POST',
        dataBinaryPath: requestPath,
        extraHeaders: ['Origin: https://unsplash.com', 'Content-Type: application/json'],
      })
      if (!/^(application\/json|application\/[A-Za-z0-9.+-]+\+json)(?:;|$)/i.test(response.headers['content-type'] ?? '')) throw protocolResponseError('POST', url, response)
      return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(response.bytes))
    })
  }

  /** Upload a resized thumbnail to Unsplash's validated S3 presigned visual-search endpoint without leaking account cookies.
   * @param targetUrl Presigned S3 POST endpoint returned by Unsplash.
   * @param fields Exact signed form fields returned by Unsplash.
   * @param file Resized raster payload and MIME type.
   * @param bounds Shared request limits.
   * @returns UTF-8 XML body from S3.
   */
  async uploadPresigned(targetUrl: string, fields: Readonly<Record<string, string>>, file: { bytes: Uint8Array; mime: string; filename: string }, bounds: RequestBounds): Promise<string> {
    if (!Number.isSafeInteger(bounds.maxBytes) || bounds.maxBytes < 1 || !Number.isSafeInteger(bounds.timeoutMs) || bounds.timeoutMs < 1) throw invalidInput('The gallery request limits are invalid.')
    let url: URL
    try { url = new URL(targetUrl) } catch { throw invalidInput('The S3 upload location is invalid.') }
    if (url.origin !== visualSearchS3Origin || url.port || url.username || url.password || url.hash) throw invalidInput('The S3 upload origin is not approved.')
    if (!file.bytes.byteLength || /[\r\n\0;"]/.test(file.mime) || /[\r\n\0;"]/.test(file.filename)) throw invalidInput('The visual search upload file metadata is invalid.')
    const formStrings: string[] = []
    for (const [key, value] of Object.entries(fields)) {
      if (!key || key.includes('=') || /[\r\n\0]/.test(key) || /[\r\n\0]/.test(value)) throw invalidInput('The S3 upload field values contain invalid characters.')
      formStrings.push(`${key}=${value}`)
    }
    const signal = AbortSignal.any([...(bounds.signal ? [bounds.signal] : []), AbortSignal.timeout(bounds.timeoutMs)])
    const directory = await mkdtemp(join(tmpdir(), 'visual-unsplash-')), jar = join(directory, 'cookies.txt')
    try {
      const uploadPath = join(directory, 'upload.bin')
      await writeFile(uploadPath, file.bytes, { mode: 0o600 })
      const response = await this.read(url, jar, directory, bounds, signal, null, {
        allowedOrigin: visualSearchS3Origin,
        method: 'POST',
        useCookies: false,
        retryAttempts: Math.max(1, this.options.maxRetryAttempts),
        extraHeaders: ['Origin: https://unsplash.com'],
        formStrings,
        formFiles: [`file=@${uploadPath};type=${file.mime};filename=${file.filename}`],
      })
      if (response.status < 200 || response.status >= 300) throw protocolResponseError('POST', url, response)
      return new TextDecoder('utf-8', { fatal: true }).decode(response.bytes)
    } catch (error) {
      if (bounds.signal?.aborted) throw new MediaError('cancelled', 'gallery', false, 'Gallery request cancelled.', 'Open the gallery again to retry.')
      if (signal.aborted) throw failed('source-request-timeout', true)
      if (error instanceof MediaError) throw error
      throw failed()
    } finally {
      if (dirname(resolve(directory)) !== resolve(tmpdir()) || !basename(directory).startsWith('visual-unsplash-')) throw failed('invalid-input')
      await rm(directory, { recursive: true, force: true })
    }
  }

  private async withUnsplashSession<T>(bounds: RequestBounds, run: (ctx: { jar: string; directory: string; signal: AbortSignal; version: string }) => Promise<T>): Promise<T> {
    if (!Number.isSafeInteger(bounds.maxBytes) || bounds.maxBytes < 1 || !Number.isSafeInteger(bounds.timeoutMs) || bounds.timeoutMs < 1) throw invalidInput('The gallery request limits are invalid.')
    const signal = AbortSignal.any([...(bounds.signal ? [bounds.signal] : []), AbortSignal.timeout(bounds.timeoutMs)])
    const directory = await mkdtemp(join(tmpdir(), 'visual-unsplash-')), jar = join(directory, 'cookies.txt')
    try {
      const writeCookies = async () => {
        const lines = this.cookies.split('; ').filter(Boolean).map(pair => { const index = pair.indexOf('='); return `unsplash.com\tFALSE\t/\tTRUE\t0\t${pair.slice(0, index)}\t${pair.slice(index + 1)}` })
        await writeFile(jar, '# Netscape HTTP Cookie File\n' + lines.join('\n') + '\n', { encoding: 'utf8', mode: 0o600 })
      }
      const ownsBootstrap = this.clientVersion === undefined
      this.clientVersion ??= (async () => {
        await writeCookies()
        const page = await this.checkedRead(new URL('/', origin), jar, directory, bounds, signal, null)
        const script = unsplashClientScript(new TextDecoder('utf-8', { fatal: true }).decode(page.bytes))
        const source = await this.checkedRead(script, jar, directory, bounds, signal, null)
        return unsplashClientVersion(new TextDecoder('utf-8', { fatal: true }).decode(source.bytes))
      })().catch(error => { this.clientVersion = undefined; throw error })
      const pendingVersion = this.clientVersion
      // The bootstrap owner drains its process before cleanup; other callers can cancel their own wait.
      const version = await (ownsBootstrap ? pendingVersion : (async () => {
        const cancelled = Promise.withResolvers<never>()
        const listener = addAbortListener(signal, () => cancelled.reject(signal.reason))
        try { return await Promise.race([pendingVersion, cancelled.promise]) }
        finally { listener[Symbol.dispose]() }
      })())
      // Concurrent first reads inherit the completed website check, not their earlier Cookie snapshot.
      await writeCookies()
      return await run({ jar, directory, signal, version })
    } catch (error) {
      if (bounds.signal?.aborted) throw new MediaError('cancelled', 'gallery', false, 'Gallery request cancelled.', 'Open the gallery again to retry.')
      if (signal.aborted) throw failed('source-request-timeout', true)
      if (error instanceof MediaError) {
        if (error.code === 'source-access-denied') this.clientVersion = undefined
        throw error
      }
      throw failed()
    } finally {
      // mkdtemp 返回的私有目录仅含本请求创建的固定文件；等待子进程关闭后再清理。
      if (dirname(resolve(directory)) !== resolve(tmpdir()) || !basename(directory).startsWith('visual-unsplash-')) throw failed('invalid-input')
      await rm(directory, { recursive: true, force: true })
    }
  }

  private async checkedRead(url: URL, jar: string, directory: string, bounds: RequestBounds, signal: AbortSignal, clientVersion: string | null, options?: CurlReadOptions) {
    let response = await this.read(url, jar, directory, bounds, signal, clientVersion, options)
    if (response.status === 401 || response.status === 200 && !/json/i.test(response.headers['content-type'] ?? '')) {
      const text = response.bytes.toString('utf8'), match = /<script[^>]*id="anubis_challenge"[^>]*>([\s\S]*?)<\/script>/.exec(text)
      if (match) {
        if (this.options.stopOnAccessCheck) throw failed('source-access-check')
        const { challenge } = challengeSchema.parse(JSON.parse(match[1]!)), digestPrefix = '0'.repeat(challenge.difficulty)
        const started = performance.now()
        let nonce = 0, digest = ''
        for (;;) {
          signal.throwIfAborted()
          digest = createHash('sha256').update(challenge.randomData + nonce).digest('hex')
          if (digest.startsWith(digestPrefix)) break
          nonce++
          if (nonce % 2048 === 0) await setImmediate(undefined, { signal })
        }
        const pass = new URL('/.within.website/x/cmd/anubis/api/pass-challenge', origin)
        for (const [name, value] of Object.entries({ id: challenge.id, response: digest, nonce: String(nonce), elapsedTime: String(Math.max(1, Math.round(performance.now() - started))), redir: url.pathname + url.search, responseMode: 'ok' })) pass.searchParams.set(name, value)
        const admitted = await this.read(pass, jar, directory, bounds, signal, null)
        if (admitted.status !== 200) throw failed('source-access-check')
        response = await this.read(url, jar, directory, bounds, signal, clientVersion, options)
      }
    }
    if (response.status === 401) throw failed('source-auth-required')
    if (response.status === 429) throw failed('source-rate-limited', true)
    if (response.status === 403) throw new MediaError('source-access-denied', 'gallery', false,
      'Unsplash 拒绝了图库请求（HTTP 403）。', '先在浏览器中核验 Unsplash 访问和账号连接，再手动重试；不要连续重复请求。')
    if (response.status < 200 || response.status >= 300) throw protocolResponseError(options?.method ?? 'GET', url, response)
    return response
  }

  private async read(initial: URL, jar: string, directory: string, bounds: RequestBounds, signal: AbortSignal, clientVersion: string | null, options: CurlReadOptions = {}): Promise<{ status: number; headers: Record<string, string>; bytes: Buffer }> {
    const allowedOrigin = options.allowedOrigin ?? origin
    const useCookies = options.useCookies !== false
    let url = initial
    for (let redirects = 0; ; redirects++) {
      signal.throwIfAborted()
      if (url.origin !== allowedOrigin || url.username || url.password || url.hash) throw failed('invalid-input')
      let addresses: LookupAddress[]
      try { addresses = await lookup(url.hostname, { all: true, verbatim: true }) }
      catch (error) {
        signal.throwIfAborted()
        if (error instanceof Error && 'code' in error && ['ENOTFOUND', 'EAI_AGAIN'].includes(String(error.code))) throw failed('source-dns-failed', true)
        throw error
      }
      if (!addresses.length || addresses.some(address => !isPublicAddress(address.address))) throw failed('invalid-input')
      const candidates = [...addresses.filter(address => address.family === 4), ...addresses.filter(address => address.family !== 4)]
      const preferred = candidates.findIndex(address => address.address === this.nextAddress)
      if (preferred > 0) candidates.push(...candidates.splice(0, preferred))
      const bodyPath = join(directory, 'body.bin'), headerPath = join(directory, 'headers.txt')
      const accept = url.origin === origin && url.pathname === '/' ? 'text/html' : url.origin === origin && url.pathname.startsWith('/a/') ? '*/*' : 'application/json, text/plain, */*'
      const config = [
        `url = ${quote(url.href)}`,
        ...(useCookies ? [`cookie = ${quote(jar)}`, `cookie-jar = ${quote(jar)}`] : []),
        `output = ${quote(bodyPath)}`, `dump-header = ${quote(headerPath)}`,
        `user-agent = ${quote(this.options.userAgent)}`, `header = ${quote(`Accept: ${accept}`)}`, 'header = "accept-language: en-US"', 'header = "Referer: https://unsplash.com/"',
        ...(options.extraHeaders ?? []).map(item => `header = ${quote(item)}`),
        ...(clientVersion !== null && url.origin === origin && url.pathname.startsWith('/napi/') ? [`header = ${quote(`x-client-version: ${clientVersion}`)}`] : []),
        ...(options.method ? [`request = ${quote(options.method)}`] : []),
        ...(options.dataBinaryPath ? [`data-binary = ${quote(`@${options.dataBinaryPath}`)}`] : []),
        ...(options.formStrings ?? []).map(item => `form-string = ${quote(item)}`),
        ...(options.formFiles ?? []).map(item => `form = ${quote(item)}`),
      ].join('\n') + '\n'
      const retries = options.retryAttempts ?? (url.origin === origin && url.pathname.startsWith('/napi/') ? this.options.maxRetryAttempts : 0)
      // 连接层接收全部已检查地址；某个节点不可达时由 curl 回退，HTTP 请求只发到胜出的连接。
      await retryCurlRead(async attempt => {
        const index = attempt % candidates.length
        this.nextAddress = candidates[(attempt + 1) % candidates.length]!.address
        const args = ['-q', '--silent', '--show-error', '--compressed', '--proto', '=https', '--connect-timeout', String(Math.min(this.options.connectTimeoutMs, bounds.timeoutMs) / 1000), '--max-time', String(Math.ceil(bounds.timeoutMs / 1000)), '--max-filesize', String(bounds.maxBytes), '--resolve', curlResolveArgument(url.hostname, candidates, index), '--config', '-']
        await new Promise<void>((resolve, reject) => {
          const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => environmentNames.has(key.toUpperCase())))
          const child = spawn(this.options.curlBinary, args, { windowsHide: true, stdio: ['pipe', 'ignore', 'ignore'], signal, env })
          let spawnError: Error | undefined
          child.on('error', error => { spawnError = error })
          child.stdin.on('error', error => { /* 提前退出的 curl 会关闭输入管道；最终状态由 close 统一报告。 */ spawnError ??= error })
          child.on('close', code => { if (spawnError || code !== 0) reject(new CurlRequestError(code, !!spawnError && 'code' in spawnError && spawnError.code === 'ENOENT')); else resolve() })
          child.stdin.end(config)
        })
      }, retries, signal)
      if ((await stat(bodyPath)).size > bounds.maxBytes || (await stat(headerPath)).size > bounds.maxBytes) throw failed('source-protocol-error')
      const bytes = await readFile(bodyPath), rawHeaders = await readFile(headerPath, 'utf8')
      const blocks = rawHeaders.split(/\r?\n\r?\n/).filter(block => /^HTTP\/\S+\s+\d{3}/.test(block)), block = blocks.at(-1)
      if (!block) throw failed('source-protocol-error')
      const rows = block.split(/\r?\n/), status = Number(rows.shift()?.split(/\s+/)[1]), headers: Record<string, string> = {}
      for (const row of rows) { const index = row.indexOf(':'); if (index > 0) headers[row.slice(0, index).toLowerCase()] = row.slice(index + 1).trim() }
      if (useCookies) {
        const saved = await readFile(jar, 'utf8')
        try { this.cookies = normalizeCookie(saved) } catch (error) { if (saved.split(/\r?\n/).some(line => line && !line.startsWith('#'))) throw error }
      }
      if ([301, 302, 303, 307, 308].includes(status)) {
        if (options.method === 'POST' || redirects >= bounds.maxRedirects || !headers.location) throw failed('source-protocol-error')
        url = new URL(headers.location, url)
        continue
      }
      return { status, headers, bytes }
    }
  }
}
