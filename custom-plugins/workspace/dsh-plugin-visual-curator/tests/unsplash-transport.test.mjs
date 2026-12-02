/** Website metadata and account requests exercise the real transport across its curl process boundary. */
import test, { mock } from 'node:test'
import assert from 'node:assert/strict'
import childProcess from 'node:child_process'
import dns from 'node:dns/promises'
import { syncBuiltinESMExports } from 'node:module'
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { CurlUnsplashTransport, unsplashClientScript, unsplashClientVersion } from '../src/media/unsplash-transport.ts'
import { UnsplashApi } from '../src/media/unsplash.ts'

const revision = 'a'.repeat(40)
const bounds = { maxBytes: 1_000_000, timeoutMs: 10_000, maxRedirects: 3 }
const bundle = version => `self.client.headers.set("x-client-version",version); const version="${version}";`
const curlProcess = `
import {readFileSync,writeFileSync,appendFileSync} from 'node:fs';
const [statePath,logPath]=process.argv.slice(1);
let config='';for await(const chunk of process.stdin)config+=chunk;
const entries=config.trim().split('\\n').map(line=>{const i=line.indexOf(' = ');return [line.slice(0,i),JSON.parse(line.slice(i+3))]});
const fields=Object.fromEntries(entries),headers=Object.fromEntries(entries.filter(([key])=>key==='header').map(([,value])=>{const i=value.indexOf(':');return [value.slice(0,i).toLowerCase(),value.slice(i+1).trim()]}));
const url=new URL(fields.url),state=JSON.parse(readFileSync(statePath,'utf8'));
const jar=fields.cookie?readFileSync(fields.cookie,'utf8'):'';
appendFileSync(logPath,JSON.stringify({path:url.pathname,query:Object.fromEntries(url.searchParams),version:headers['x-client-version']??null,accept:headers.accept,userAgent:fields['user-agent'],verifiedCookie:jar.includes('site_check\\tfixture-verified')})+'\\n','utf8');
if(url.pathname==='/'&&state.holdHomepage){process.send('bootstrap-paused');await new Promise(resolve=>process.once('message',resolve));process.disconnect()}
let status=200,type='application/json',body;
if(url.pathname==='/'){type='text/html';body=state.html;appendFileSync(fields['cookie-jar'],'unsplash.com\\tFALSE\\t/\\tTRUE\\t0\\tsite_check\\tfixture-verified\\n','utf8')}
if(url.pathname.startsWith('/a/')){type='text/javascript';body=state.script}
if(url.pathname.startsWith('/napi/')){
 status=headers['x-client-version']===state.version?(state.apiStatus??200):403;
 body=JSON.stringify(url.pathname==='/napi/me'?{id:'fixture-person',username:'fixture_user',name:'Fixture',total_collections:1}:url.pathname.endsWith('/download')?{url:'https://images.unsplash.com/sample?download=true'}:{total:1,total_pages:1,results:[{id:'sample',width:1200,height:800,urls:{small:'https://images.unsplash.com/sample?w=400',regular:'https://images.unsplash.com/sample?w=1200',raw:'https://images.unsplash.com/sample'},premium:false}]});
}
const response=state.responses?.[url.pathname];
if(response)({status,type,body}=response);
if(body===undefined)process.exit(2);
writeFileSync(fields.output,body,'utf8');writeFileSync(fields['dump-header'],'HTTP/1.1 '+status+' Fixture\\r\\ncontent-type: '+type+'\\r\\n\\r\\n','utf8');
`

async function fixture(run) {
  const directory = await mkdtemp(join(tmpdir(), 'unsplash-transport-test-'))
  const statePath = join(directory, 'state.json'), logPath = join(directory, 'reads.jsonl')
  const state = { html: '<script defer src="/a/en-US/main.fixture.js"></script>', script: bundle(revision), version: revision }
  await writeFile(statePath, JSON.stringify(state), 'utf8')
  await writeFile(logPath, '', 'utf8')
  const spawn = childProcess.spawn
  const bootstrap = Promise.withResolvers()
  const processMock = mock.method(childProcess, 'spawn', (_binary, _args, options) => {
    const child = spawn(process.execPath, ['--input-type=module', '--eval', curlProcess, statePath, logPath], { ...options, stdio: ['pipe', 'ignore', 'ignore', 'ipc'] })
    child.on('message', message => { if (message === 'bootstrap-paused') bootstrap.resolve(child) })
    return child
  })
  const dnsMock = mock.method(dns, 'lookup', async () => [{ address: '151.101.65.181', family: 4 }])
  syncBuiltinESMExports()
  const transport = new CurlUnsplashTransport('un_sesh=fixture-private', { curlBinary: 'curl', userAgent: 'fixture-browser', connectTimeoutMs: 1000, maxRetryAttempts: 1 })
  try {
    await run({ transport, state, paused: () => bootstrap.promise, save: () => writeFile(statePath, JSON.stringify(state), 'utf8'), reads: async () => (await readFile(logPath, 'utf8')).trim().split('\n').filter(Boolean).map(line => JSON.parse(line)) })
  } finally {
    processMock.mock.restore(); dnsMock.mock.restore(); syncBuiltinESMExports()
    await rm(directory, { recursive: true, force: true })
  }
}

test('main script discovery accepts only one fixed first-party asset and one version definition', () => {
  assert.equal(unsplashClientScript('<script src="https://unsplash.com/a/en-US/main.release.js"></script>').href, 'https://unsplash.com/a/en-US/main.release.js')
  for (const html of ['<script src="https://other.example/a/en-US/main.release.js"></script>', '<script data-src="/a/en-US/main.release.js"></script>', '<script src="/a/en-US/main.release.js?redirect=other"></script>', '<script src="/a/en-US/main.one.js"></script><script src="/a/en-US/main.two.js"></script>']) assert.throws(() => unsplashClientScript(html), { code: 'source-protocol-error' })
  assert.equal(unsplashClientVersion(bundle(revision)), revision)
  for (const source of [`const version="${revision}"`, 'headers.set("x-client-version",version)', `${bundle(revision)};const other="${'b'.repeat(40)}"`]) assert.throws(() => unsplashClientVersion(source), { code: 'source-protocol-error' })
})

test('identity, search and download requests share the discovered client version and verified session', async () => fixture(async ({ transport, reads }) => {
  const api = new UnsplashApi(transport)
  const me = await api.me(bounds)
  const photos = await api.photos({ kind: 'search', query: 'woman wildflower meadow' }, null, 20, bounds)
  const download = await api.download('sample', bounds, photos.items[0].referenceUrl)
  const requests = await reads()
  assert.equal(requests.every(request => request.userAgent === 'fixture-browser'), true)
  assert.equal(requests.filter(request => request.path.startsWith('/napi/')).every(request => request.version === revision && request.verifiedCookie), true)
  const actual = { user: me.username, photoIds: photos.items.map(photo => photo.id), download, requests: requests.map(({ path, query, version, accept }) => ({ path, query, version: version === null ? null : 'current-site-version', accept })) }
  assert.deepEqual(actual, JSON.parse(await readFile(new URL('./fixtures/unsplash-client-bootstrap.expected.json', import.meta.url), 'utf8')))
}))

test('concurrent first searches wait for one bootstrap and inherit its completed access check', async () => fixture(async ({ transport, reads }) => {
  await Promise.all([1, 2, 3].map(page => transport.request('/search/photos', { query: 'forest', page, per_page: 20 }, bounds)))
  const requests = await reads()
  assert.equal(requests.filter(request => request.path === '/').length, 1)
  assert.equal(requests.filter(request => request.path.startsWith('/a/')).length, 1)
  assert.deepEqual(requests.filter(request => request.path.startsWith('/napi/')).map(request => request.query.page).sort(), ['1', '2', '3'])
  assert.equal(requests.filter(request => request.path.startsWith('/napi/')).every(request => request.verifiedCookie), true)
}))

test('a cancelled metadata waiter settles without cancelling or waiting for the bootstrap owner', async () => fixture(async ({ transport, state, save, paused, reads }) => {
  state.holdHomepage = true; await save()
  const first = transport.request('/search/photos', { query: 'owner' }, bounds)
  const child = await paused(), controller = new AbortController(), bailout = new AbortController()
  try {
    const second = transport.request('/search/photos', { query: 'cancelled' }, { ...bounds, signal: controller.signal })
    controller.abort()
    await assert.rejects(Promise.race([second, delay(5000, undefined, { signal: bailout.signal }).then(() => { throw new Error('Cancelled waiter did not settle while bootstrap was paused') })]), { code: 'cancelled' })
  } finally { bailout.abort(); child.send('continue'); await first }
  assert.deepEqual((await reads()).filter(request => request.path.startsWith('/napi/')).map(request => request.query.query), ['owner'])
}))

test('a denial stops the API call once and only a later caller discovers a changed website version', async () => fixture(async ({ transport, state, save, reads }) => {
  state.apiStatus = 403; await save()
  await assert.rejects(transport.request('/search/photos', { query: 'forest' }, bounds), { code: 'source-access-denied', retryable: false })
  assert.equal((await reads()).filter(request => request.path.startsWith('/napi/')).length, 1)
  state.version = 'b'.repeat(40); state.script = bundle(state.version); state.apiStatus = 200; await save()
  await transport.request('/search/photos', { query: 'forest' }, bounds)
  const requests = await reads()
  assert.equal(requests.filter(request => request.path === '/').length, 2)
  assert.deepEqual(requests.filter(request => request.path.startsWith('/napi/')).map(request => request.version), [revision, state.version])
}))

test('unsupported website metadata fails before the API and does not leave a failed bootstrap cached', async () => fixture(async ({ transport, state, save, reads }) => {
  state.html = '<script src="https://other.example/main.js"></script>'; await save()
  await assert.rejects(transport.request('/me', {}, bounds), { code: 'source-protocol-error' })
  assert.deepEqual((await reads()).map(request => request.path), ['/'])
  state.html = '<script src="/a/en-US/main.fixture.js"></script>'; await save()
  await transport.request('/me', {}, bounds)
}))

test('valid client metadata does not turn authentication or quota failures into success or automatic retries', async () => fixture(async ({ transport, state, save, reads }) => {
  state.apiStatus = 401; await save()
  await assert.rejects(transport.request('/me', {}, bounds), { code: 'source-auth-required' })
  state.apiStatus = 429; await save()
  await assert.rejects(transport.request('/search/photos', { query: 'forest' }, bounds), { code: 'source-rate-limited' })
  assert.equal((await reads()).filter(request => request.path.startsWith('/napi/')).length, 2)
  assert.equal((await reads()).filter(request => request.path === '/').length, 1)
}))

test('protocol failures report only the method, fixed route, HTTP status and normalized MIME', async () => fixture(async ({ transport, state, save, reads }) => {
  const privateId = 'fixture-private-id'
  const privateKey = 'fixture-private-key'
  const privateQuery = 'fixture-private-query'
  const privateMime = 'fixture-private-mime'
  const privateBody = 'fixture-private-body'
  const resultsPath = `/search/by_image/${privateId}`
  const uploadPath = `/${privateKey}`
  state.responses = {
    [`/napi${resultsPath}`]: { status: 502, type: `Text/Plain; metadata=${privateMime}`, body: privateBody },
    '/napi/search/by_image': { status: 201, type: `Text/Json; metadata=${privateMime}`, body: privateBody },
    [uploadPath]: { status: 400, type: `invalid MIME ${privateMime}`, body: privateBody },
  }
  await save()

  const failures = [
    [() => transport.request(resultsPath, { private: privateQuery }, bounds), 'GET /napi/search/by_image/:id -> HTTP 502 (text/plain)'],
    [() => transport.postJson('/search/by_image', { upload: privateKey }, bounds), 'POST /napi/search/by_image -> HTTP 201 (text/json)'],
    [() => transport.uploadPresigned(`https://searched-images.s3.us-west-2.amazonaws.com${uploadPath}?signature=${privateQuery}`, { key: privateKey }, { bytes: new Uint8Array([1]), mime: 'image/png', filename: 'synthetic.png' }, bounds),
      'POST s3:visual-search-upload -> HTTP 400 (unknown)'],
  ]
  for (const [run, detail] of failures) {
    await assert.rejects(run(), error => {
      assert.equal(error.code, 'source-protocol-error')
      assert.equal(error.stage, 'gallery')
      assert.equal(error.retryable, false)
      assert.equal(error.safeMessage, `Unable to read the Unsplash gallery. ${detail}`)
      const serialized = `${error.stack}\n${JSON.stringify(error)}`
      for (const secret of [privateId, privateKey, privateQuery, privateMime, privateBody, 'un_sesh', 'searched-images.s3.us-west-2.amazonaws.com']) {
        assert.ok(!serialized.includes(secret), `Unexpected private text in error for ${detail}`)
      }
      return true
    })
  }
  assert.deepEqual((await reads()).map(request => request.path), ['/', '/a/en-US/main.fixture.js', `/napi${resultsPath}`, '/napi/search/by_image', uploadPath])
}))
