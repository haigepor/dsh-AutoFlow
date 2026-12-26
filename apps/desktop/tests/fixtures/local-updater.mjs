/** Actual Electron HTTP/download qualification; installer execution is forbidden. */
import { mandatoryFrame } from './mandatory-frame.mjs'
import { setTimeout as delay } from 'node:timers/promises'
import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import fs from 'node:fs'
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises'
import { join, sep } from 'node:path'
import { app, BrowserWindow, protocol, shell, clipboard } from 'electron'
import { getNetSession } from 'electron-updater/out/electronHttpExecutor.js'
import { fileURLToPath } from 'node:url'
import updaterModule from 'electron-updater'
import { DesktopUpdateCoordinator } from '../../lib/types/update-coordinator.js'
import { presentDesktopUpdate } from '../../lib/types/update-presentation.js'
import { desktopUpdateWarning, resolveDesktopLocale } from '../../lib/types/locale.js'
import { createUpdateServer } from './update-server.mjs'
import { DesktopMandatoryUpdatePolicy, resolveDesktopPolicyConfig } from '../../lib/types/mandatory-update-policy.js'
import { DesktopMandatoryUpdateWindow } from '../../lib/types/mandatory-update-window.js'
import { DesktopUpdatePreparationError } from '../../lib/types/update-error.js'
import { DesktopUpdateHttpExecutor } from '../../lib/types/updates/electron-updater/http-executor.js'
import { DesktopUpdateDownload, desktopDownloadConfig } from '../../lib/types/update-download.js'
import { DesktopUpdateOverlays } from '../../lib/types/update-overlay.js'
import { qualifyUpdateDialogs } from './update-dialogs.mjs'
import { qualifyUpdateNetwork } from './update-network.mjs'
import { createDesktopUpdateFetch } from '../../lib/types/update-fetch.js'

const root = process.env.DSH_LOCAL_UPDATE_TEST_ROOT
assert.ok(root, 'The launcher must allocate a private test root')
app.setPath('userData', join(root, 'electron'))
// Sequential window scenarios share one Electron process; main() owns its final exit.
app.on('window-all-closed', () => {})
protocol.registerSchemesAsPrivileged([{ scheme: 'dsh-app', privileges: { standard: true, secure: true, supportFetchAPI: true } }])
const cases = []
const presentations = []
let screenshot = { captured: false, reason: 'not attempted' }
let dialogScreenshots = []
let dialogCaptureFailures = []
const { NsisUpdater } = updaterModule
const messages = resolveDesktopLocale('zh-CN').messages

async function main() {
  await app.whenReady()
  const server = await createUpdateServer()
  let serial = 0
  const fixtures = []
  async function fixture(mode = 'healthy', timeoutMs = 60_000, resumable = false, reuseDirectory, downloadSettings = {}, installedVersion = '1.0.0') {
    server.select(mode)
    const directory = reuseDirectory ?? join(root, String(++serial))
    await mkdir(directory, { recursive: true })
    const config = join(directory, 'app-update.yml')
    // Unsigned inert bytes are confined to this fixture; production configuration is never loaded or changed.
    await writeFile(config, `updaterCacheDirName: cache\n`)
    const forbidden = () => { throw new Error('Unexpected application quit or relaunch') }
    const updater = new NsisUpdater(undefined, {
      version: installedVersion, name: 'local-update-qualification', isPackaged: true,
      appUpdateConfigPath: config, userDataPath: directory, baseCachePath: directory,
      whenReady: async () => {}, quit: forbidden, relaunch: forbidden, onQuit: forbidden,
    })
    updater.logger = null
    let coordinator
    const transferred = Promise.withResolvers()
    const download = resumable ? new DesktopUpdateDownload(desktopDownloadConfig(join(directory, 'resume'), downloadSettings),
      createDesktopUpdateFetch(getNetSession(), (auth, callback) => { if (!updater.emit('login', auth, callback)) callback() }),
      progress => coordinator.transfer(progress)) : undefined
    await download?.initialize()
    const transport = new DesktopUpdateHttpExecutor(timeoutMs, undefined, download)
    updater.httpExecutor = transport
    updater.disableDifferentialDownload = true
    updater.disableWebInstaller = true
    updater.setFeedURL({ provider: 'generic', url: server.url, channel: 'nightly' })
    const installations = []
    const states = []
    let observer = () => {}
    let restart = async () => true
    updater.quitAndInstall = (...args) => { installations.push(args) }
    coordinator = new DesktopUpdateCoordinator(state => {
      states.push(state)
      observer(state)
      if (state.download?.transferred > 0) transferred.resolve()
      return state
    }, () => restart(), updater, () => true, () => installedVersion, undefined, 'nightly', download, transport)
    const result = { updater, coordinator, installations, states, directory, download, transferred: () => transferred.promise,
      observe: listener => { observer = listener },
      restart: handler => { restart = handler } }
    fixtures.push(result)
    return result
  }
  async function scenario(name, run) { await run(); cases.push(name); console.log(`local updater: ${name}`) }
  try {
    await scenario('calendar-upgrades-preserve-native-version-files-and-downgrade-protection', async () => {
      for (const [installed, candidate, available] of [
        ['0.2.3-alpha.3.20261206091500', '0.2.3-alpha.3.20261207.1', true],
        ['0.2.3-alpha.3.20261207235959.2', '0.2.3-alpha.3.20261207.3', true],
        ['0.2.3-alpha.3.20261207.3', '0.2.3-alpha.3.20261206091500', false],
        ['0.2.3-alpha.4', '0.2.3-alpha.3.20991231.99', false],
      ]) {
        const f = await fixture('healthy', 60_000, false, undefined, {}, installed)
        server.select('healthy', candidate)
        const state = await f.coordinator.check()
        assert.equal(state.phase, available ? 'available' : 'idle')
        assert.equal(f.updater.currentVersion.version, installed)
        assert.equal(f.updater.allowDowngrade, false)
        if (available) {
          assert.equal(state.version, candidate)
          assert.equal((await f.coordinator.download(candidate)).phase, 'ready')
        }
        assert.equal(f.installations.length, 0)
      }
    })
    await scenario('isolated-electron-proxy-and-certificate-qualification', async () => {
      cases.push(...await qualifyUpdateNetwork(root))
    })
    await scenario('native-updater-pause-cleanup-and-owner-recreation-preserve-resume', async () => {
      const f = await fixture('hold-download', 60_000, true)
      const available = await f.coordinator.check()
      const pending = f.coordinator.download(available.version)
      await f.transferred()
      await f.coordinator.pauseDownload()
      assert.equal((await pending).download.stage, 'paused')
      assert.equal(f.installations.length, 0)
      const checkpoint = JSON.parse(await readFile(join(f.directory, 'resume', 'checkpoint.json'), 'utf8'))
      assert.ok(checkpoint.bytes > 0 && checkpoint.bytes < server.payload.length)
      f.coordinator.dispose()
      const next = await fixture('healthy', 60_000, true, f.directory)
      await next.coordinator.check()
      const completed = await next.coordinator.download(available.version)
      assert.equal(completed.phase, 'ready')
      assert.equal(server.ranges.at(-1), `bytes=${checkpoint.bytes}-`)
      assert.equal(next.installations.length, 0)
      const paths = await next.updater.downloadUpdate()
      assert.deepEqual(await readFile(paths[0]), server.payload)
    })
    await scenario('parallel-electron-intervals-pause-and-restart-before-native-preparation', async () => {
      const settings = { DSH_DESKTOP_UPDATE_CONNECTIONS: '4', DSH_DESKTOP_UPDATE_PIECE_BYTES: '65536' }
      const f = await fixture('hold-download', 60_000, true, undefined, settings)
      const available = await f.coordinator.check()
      const pending = f.coordinator.download(available.version)
      await f.transferred()
      await f.coordinator.pauseDownload()
      assert.equal((await pending).download.stage, 'paused')
      const name = (await readdir(join(f.directory, 'resume'))).find(name => /^ranges-.*\.json$/.test(name))
      assert.ok(name)
      const saved = JSON.parse(await readFile(join(f.directory, 'resume', name), 'utf8'))
      assert.ok(saved.pieces.some(piece => piece.bytes > 0))
      f.coordinator.dispose()
      const before = server.ranges.length
      const next = await fixture('healthy', 60_000, true, f.directory, settings)
      await next.coordinator.check()
      assert.equal((await next.coordinator.download(available.version)).phase, 'ready')
      assert.ok(server.ranges.slice(before).every(range => /^bytes=\d+-\d+$/.test(range)))
      assert.deepEqual(await readFile(next.updater.installerPath), server.payload)
      assert.equal(next.installations.length, 0)
    })
    await scenario('parallel-forced-electron-exit-restores-only-journaled-intervals-in-a-new-process', async () => {
      const directory = join(root, 'process-restart')
      await mkdir(join(directory, 'chromium'), { recursive: true })
      const environment = Object.fromEntries(Object.entries(process.env).filter(([key]) =>
        !/KEY|SECRET|TOKEN|PASSWORD|^NODE_OPTIONS$|^ELECTRON_RUN_AS_NODE$/i.test(key)))
      const launch = () => {
        const child = spawn(process.execPath, [fileURLToPath(new URL('./range-download-child.mjs', import.meta.url))], {
          windowsHide: true, stdio: ['ignore', 'ignore', 'pipe', 'ipc'], env: { ...environment,
            DSH_RANGE_TEST_ROOT: directory, DSH_RANGE_TEST_URL: `${server.url}payload.exe`,
            DSH_RANGE_TEST_SIZE: String(server.payload.length),
            DSH_RANGE_TEST_SHA512: createHash('sha512').update(server.payload).digest('base64') },
        })
        let stderr = ''
        child.stderr.on('data', chunk => { stderr += chunk.toString() })
        const closed = new Promise((resolve, reject) => {
          child.once('error', reject)
          child.once('close', (code, signal) => resolve({ code, signal, stderr }))
        })
        return { child, closed }
      }
      server.select('hold-after-prefix')
      const first = launch()
      try {
        await new Promise((resolve, reject) => {
          const timeout = setTimeout(() => reject(new Error('Child did not flush an interval')), 10000)
          first.child.on('message', message => { if (message.kind === 'checkpoint') { clearTimeout(timeout); resolve() } })
          first.closed.then(result => { clearTimeout(timeout); reject(new Error(`Child exited before interruption: ${JSON.stringify(result)}`)) }, reject)
        })
      } finally { first.child.kill(); await first.closed }
      const name = (await readdir(join(directory, 'cache'))).find(name => /^ranges-.*\.json$/.test(name))
      assert.ok(name)
      const saved = JSON.parse(await readFile(join(directory, 'cache', name), 'utf8'))
      const partial = saved.pieces.find(piece => piece.bytes === 65536 && piece.bytes < saved.pieceBytes)
      assert.ok(partial)
      const before = server.ranges.length
      server.select('healthy')
      const next = launch()
      const result = await next.closed
      assert.equal(result.code, 0, result.stderr)
      assert.ok(server.ranges.slice(before).some(range => range.startsWith(`bytes=${partial.index * saved.pieceBytes + partial.bytes}-`)))
      assert.deepEqual(await readFile(join(directory, 'verified.exe')), server.payload)
    })
    await scenario('parallel-partial-positional-write-enospc-never-reaches-installation-and-can-retry', async () => {
      const f = await fixture('healthy', 60_000, true, undefined,
        { DSH_DESKTOP_UPDATE_CONNECTIONS: '4', DSH_DESKTOP_UPDATE_PIECE_BYTES: '65536' })
      const available = await f.coordinator.check()
      const marker = await fs.promises.open(join(f.directory, 'handle-marker'), 'w')
      const prototype = Object.getPrototypeOf(marker)
      const original = prototype.write
      await marker.close()
      let written = 0
      prototype.write = async function (buffer, offset, length, position) {
        if (written === 0 && typeof position === 'number') {
          const result = await original.call(this, buffer, offset, Math.min(length, 1024), position)
          written += result.bytesWritten
          throw Object.assign(new Error('ENOSPC: injected after a real partial positional write'), { code: 'ENOSPC' })
        }
        return original.call(this, buffer, offset, length, position)
      }
      try {
        const result = await f.coordinator.download(available.version)
        assert.equal(result.phase, 'error')
        assert.match(result.message, /ENOSPC/)
        assert.ok(written > 0)
        assert.equal(f.updater.installerPath, null)
        assert.equal(f.installations.length, 0)
      } finally { prototype.write = original }
      assert.equal((await f.coordinator.download(available.version)).phase, 'ready')
      assert.deepEqual(await readFile(f.updater.installerPath), server.payload)
      assert.equal(f.installations.length, 0)
    })
    await scenario('same-version-no-update', async () => {
      const f = await fixture()
      server.select('healthy', '1.0.0')
      assert.deepEqual(await f.coordinator.check(true), { phase: 'idle' })
    })
    await scenario('older-version-no-downgrade', async () => {
      const f = await fixture()
      server.select('healthy', '0.9.0')
      assert.equal((await f.coordinator.check(true)).phase, 'idle')
    })
    for (const mode of ['feed-404', 'feed-408', 'invalid-yaml']) {
      await scenario(`${mode}-silent-auto-visible-manual-recovery`, async () => {
        const f = await fixture(mode)
        assert.equal((await f.coordinator.check()).failedOperation, 'check')
        assert.equal(f.states.length, 0)
        assert.equal((await f.coordinator.check(true)).failedOperation, 'check')
        assert.equal(f.coordinator.state.phase, 'error')
        server.select('healthy')
        assert.equal((await f.coordinator.check(true)).phase, 'available')
      })
    }
    await scenario('stalled-feed-request-times-out-and-recovers', async () => {
      const f = await fixture('feed-stall', 1000)
      const failure = await f.coordinator.check(true)
      assert.equal(failure.failedOperation, 'check')
      assert.match(failure.message, /timed out/)
      server.select('healthy')
      assert.equal((await f.coordinator.check(true)).phase, 'available')
    })
    await scenario('concurrent-checks-use-one-request', async () => {
      const f = await fixture('hold-check')
      const before = server.requests.length
      const checks = [f.coordinator.check(), f.coordinator.check(true)]
      await server.arrived()
      try { assert.equal(server.requests.length - before, 1) }
      finally { server.release() }
      assert.ok((await Promise.all(checks)).every(state => state.phase === 'available'))
    })
    await scenario('same-feed-url-observes-new-release', async () => {
      const f = await fixture()
      assert.equal((await f.coordinator.check()).version, '1.0.1-nightly.1')
      server.select('healthy', '1.0.1-nightly.2')
      assert.equal((await f.coordinator.check()).version, '1.0.1-nightly.2')
      await assert.rejects(f.coordinator.download('1.0.1-nightly.1'), /stale/)
    })
    await scenario('user-download-progress-hash-and-separate-install', async () => {
      const f = await fixture('hold-download')
      const before = server.requests.length
      const available = await f.coordinator.check()
      assert.equal(available.phase, 'available')
      assert.equal(server.requests.length - before, 1)
      await assert.rejects(f.coordinator.install(available.version), /not ready/)
      await assert.rejects(f.coordinator.download('1.0.9-nightly.1'), /stale/)
      const downloads = [f.coordinator.download(available.version), f.coordinator.download(available.version)]
      await server.arrived()
      try {
        assert.equal(f.coordinator.state.phase, 'downloading')
        assert.equal((await f.coordinator.check(true)).phase, 'downloading')
        assert.equal(server.requests.length - before, 2)
        assert.equal(f.installations.length, 0)
      } finally { server.release() }
      assert.ok((await Promise.all(downloads)).every(state => state.phase === 'ready'))
      assert.deepEqual(await readFile(f.updater.installerPath), server.payload)
      assert.equal(f.installations.length, 0)
      assert.ok(f.states.some(state => state.phase === 'verifying'))
      const readyRequests = server.requests.length
      server.select('healthy', '1.0.1-nightly.2')
      await f.coordinator.check(true)
      await f.coordinator.download(available.version)
      assert.equal(server.requests.length, readyRequests)
      assert.equal(f.coordinator.state.version, '1.0.1-nightly.1')
      f.restart(async () => false)
      assert.equal((await f.coordinator.install(available.version)).phase, 'ready')
      assert.equal(f.installations.length, 0)
      f.restart(async () => { throw new Error('Host clean stop failed') })
      assert.equal((await f.coordinator.install(available.version)).failedOperation, 'install')
      assert.equal(f.installations.length, 0)
      f.restart(async () => true)
      assert.equal((await f.coordinator.install(available.version)).phase, 'installing')
      assert.deepEqual(f.installations, [[true, true]])
      presentations.push(...f.states.map(state => ({ phase: state.phase, ...presentDesktopUpdate(state) })))
    })
    for (const mode of ['download-404', 'corrupt', 'disconnect', 'download-stall']) {
      await scenario(`${mode}-explicit-retry`, async () => {
        const f = await fixture(mode, mode === 'download-stall' ? 1000 : 60_000)
        const available = await f.coordinator.check()
        const failure = await f.coordinator.download(available.version)
        assert.equal(failure.phase, 'error')
        assert.equal(failure.failedOperation, 'download')
        if (mode === 'corrupt') assert.match(failure.message, /checksum mismatch/i)
        if (mode === 'download-stall') assert.match(failure.message, /timed out/)
        assert.equal(f.updater.installerPath, null)
        const presentation = presentDesktopUpdate(failure)
        assert.equal(presentation.phase, 'error')
        assert.equal(presentation.failure, 'download')
        assert.equal(f.installations.length, 0)
        const before = server.requests.length
        await f.coordinator.check()
        assert.equal(server.requests.length, before)
        server.select('healthy')
        assert.equal((await f.coordinator.download(available.version)).phase, 'ready')
      })
    }
    await scenario('download-write-enospc-clears-partial-file-and-retries', async () => {
      const f = await fixture()
      const available = await f.coordinator.check()
      const original = fs.createWriteStream
      let written = 0
      const closed = []
      // Only this fixture's executable stream injects ENOSPC, after a real partial write.
      fs.createWriteStream = (file, options) => {
        if (typeof file !== 'string' || !file.startsWith(f.directory + sep) || !file.endsWith('.exe')) return original(file, options)
        const stream = original(file, { ...options, fs: {
          open: fs.open, close: fs.close,
          write(fd, buffer, offset, length, position, callback) {
            fs.write(fd, buffer, offset, Math.min(length, 1024), position, (error, bytes) => {
              written += bytes ?? 0
              callback(error ?? Object.assign(new Error('ENOSPC: no space left on device, write'), { code: 'ENOSPC' }), bytes)
            })
          },
        } })
        closed.push(new Promise(resolve => stream.once('close', resolve)))
        return stream
      }
      try {
        const failure = await f.coordinator.download(available.version)
        assert.equal(failure.phase, 'error')
        assert.equal(failure.failedOperation, 'download')
        assert.equal(failure.downloadFailure, 'space')
        assert.match(failure.message, /ENOSPC/)
        assert.ok(written > 0 && written < server.payload.length, 'The fault must follow a partial file write')
        assert.equal(f.updater.installerPath, null)
        assert.ok(!f.states.some(state => state.phase === 'ready'))
        await assert.rejects(f.coordinator.install(available.version), /not ready/)
        const count = server.requests.length
        await f.coordinator.check()
        assert.equal(server.requests.length, count, 'Automatic checks must not retry a failed write')
      } finally { fs.createWriteStream = original; await Promise.all(closed) }
      assert.equal(fs.createWriteStream, original)
      const cache = await readdir(join(f.directory, 'cache'), { recursive: true })
      assert.ok(!cache.some(file => file.endsWith('.exe') || file.endsWith('update-info.json')), 'Partial bytes must not remain installable')
      const presentation = presentDesktopUpdate(f.coordinator.state)
      assert.equal(presentation.phase, 'error')
      assert.equal(presentation.failure, 'download-space')
      assert.equal((await f.coordinator.download(available.version)).phase, 'ready')
      assert.deepEqual(await readFile(f.updater.installerPath), server.payload)
      assert.equal(f.installations.length, 0)
    })
    await scenario('disposed-check-does-not-publish', async () => {
      const f = await fixture('hold-check')
      const check = f.coordinator.check()
      await server.arrived()
      f.coordinator.dispose()
      server.release()
      await check
      assert.equal(f.states.length, 0)
    })
    await scenario('ordinary-real-dialog-cancel-and-explicit-install', async () => {
      const result = await qualifyUpdateDialogs(root, (mode, timeout, resumable, directory) => fixture(mode, timeout, resumable, directory,
        { DSH_DESKTOP_UPDATE_CONNECTIONS: '4', DSH_DESKTOP_UPDATE_PIECE_BYTES: '65536' }))
      dialogScreenshots = result.screenshots
      dialogCaptureFailures = result.captureFailures
    })
    await scenario('mandatory-real-window-policy-download-retry-and-clear', async () => {
      protocol.handle('dsh-app', async request => {
        if (new URL(request.url).hostname === 'app') return new Response('<!doctype html><title>Updater qualification</title>', { headers: { 'content-type': 'text/html' } })
        const path = new URL(request.url).pathname.slice(1)
        assert.ok(['design-platform.css', 'shell-theme.js', 'mandatory-update-frame.js', 'mandatory-update.html', 'mandatory-update.js',
          'mandatory-update.css', 'update-dialog.css', 'download-controls.js', 'download-controls.css', 'assets/update-download-whale-v1.webp'].includes(path))
        const mime = path.endsWith('.js') ? 'text/javascript' : path.endsWith('.css') ? 'text/css' : 'text/html'
        const directory = path === 'design-platform.css' ? '../../lib/welcome'
          : ['download-controls.js', 'download-controls.css'].includes(path) ? '../../lib/shell' : '../../renderer'
        return new Response(await readFile(new URL(`${directory}/${path}`, import.meta.url)),
          { headers: { 'content-type': path.endsWith('.webp') ? 'image/webp' : mime } })
      })
      const parent = new BrowserWindow({ show: true, width: 900, height: 650, webPreferences: { preload: fileURLToPath(new URL('../../lib/preload-app.cjs', import.meta.url)), sandbox: true, contextIsolation: true } })
      const f = await fixture('hold-download')
      const config = resolveDesktopPolicyConfig({ origin: server.url, allowedPageOrigins: ['https://downloads.example.com'],
        intervalMs: 600_000, timeoutMs: 1000 }, true)
      let modal
      const policy = new DesktopMandatoryUpdatePolicy(config, { platform: 'win32', arch: process.arch, bundledDshVersion: '1.0.0' },
        () => { modal?.sync() }, undefined,
        () => ({ version: '1.0.0', locale: 'zh-CN', timezoneOffsetSeconds: -new Date().getTimezoneOffset() * 60 }))
      let activeLocale = resolveDesktopLocale('en')
      modal = new DesktopMandatoryUpdateWindow({
        overlays: new DesktopUpdateOverlays(),
        preload: fileURLToPath(new URL('../../lib/preload-mandatory.cjs', import.meta.url)),
        locale: () => activeLocale, allowedPageOrigins: config.allowedPageOrigins,
        parent: () => parent, policy: () => policy.state, update: () => f.coordinator.state,
        refresh: async () => { await Promise.all([policy.check('manual', true), f.coordinator.check(true)]); modal.sync() },
        download: async version => { const pending = f.coordinator.download(version); await Promise.resolve(); modal.sync();
          const state = await pending; modal.sync();
          return state.phase === 'ready' ? f.coordinator.install(version) : state },
        install: async version => { const state = await f.coordinator.install(version); modal.sync(); return state },
      })
      const originalOpen = shell.openExternal
      f.restart(() => modal.confirm(f.coordinator.state.version, desktopUpdateWarning(resolveDesktopLocale('zh-CN').messages, 'session')))
      const originalRead = clipboard.readText
      const originalCopy = clipboard.writeText
      const opened = []
      const copied = []
      shell.openExternal = async url => { opened.push(url); throw new Error('Simulated unavailable browser') }
      clipboard.writeText = async value => { copied.push(value) }
      clipboard.readText = async () => copied.at(-1)
      try {
        await parent.loadURL('dsh-app://app/')
        server.policy('force')
        await policy.check('launch')
        const window = modal.confirmationWindow
        assert.ok(window)
        const contents = process.platform === 'win32' ? await mandatoryFrame(parent)
          : parent.contentView.children.at(-1).webContents
        // Windows scripts the embedded frame but captures the owning WebContents.
        const captureSurface = process.platform === 'win32' ? parent.webContents : contents
        assert.equal(window.isModal(), false)
        assert.equal(parent.isEnabled(), true)
        surface.on('console-message', event => { console.log('mandatory renderer:', event.message) })
        surface.on('preload-error', (_event, _path, error) => { console.error('mandatory preload:', error) })
        async function until(expression) {
          try { return await contents.executeJavaScript(`new Promise((resolve, reject) => {
            const observer = new MutationObserver(check);
            const deadline = setTimeout(() => { observer.disconnect(); reject(new Error('Modal DOM condition timed out')); }, 10000);
            function check() { if (${expression}) { observer.disconnect(); clearTimeout(deadline); resolve(true); } }
            observer.observe(document, { subtree: true, childList: true, attributes: true, characterData: true }); check();
          })`) } catch (error) {
            console.error('Modal condition:', expression, await contents.executeJavaScript('({ url: location.href, text: document.body?.innerText, bridge: typeof window.dshMandatoryUpdate })'))
            throw error
          }
        }
        await until("document.getElementById('title')?.textContent === '需要更新'")
        await until("document.documentElement.lang === 'en'")
        activeLocale = resolveDesktopLocale('zh-CN')
        modal.sync()
        await until("document.documentElement.lang === 'zh-CN'")
        assert.equal(await contents.executeJavaScript("document.querySelector('#title b') === null"), true)
        if (process.platform === 'win32') {
          assert.equal(window, parent)
          assert.equal(parent.getChildWindows().length, 0)
        }
        assert.equal(await contents.executeJavaScript("document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', cancelable: true }))"), false)
        assert.equal(window.isDestroyed(), false)
        assert.equal(f.installations.length, 0)
        assert.equal(await contents.executeJavaScript("document.getElementById('page') === null && document.getElementById('copy') === null"), true)
        assert.deepEqual(opened, [])
        assert.deepEqual(copied, [])
        await f.coordinator.check()
        modal.sync()
        await until("!document.getElementById('update').hidden")
        await contents.executeJavaScript("document.getElementById('update').click()")
        await server.arrived()
        assert.equal(f.coordinator.state.phase, 'downloading')
        assert.equal(await contents.executeJavaScript("document.getElementById('page') === null"), true)
        server.release()
        await until(`document.getElementById('update').textContent === ${JSON.stringify(messages.updateStopTasks)} && !document.getElementById('update').disabled`)
        assert.equal(f.installations.length, 0)
        assert.equal(modal.confirmationWindow, window)
        server.policy('stall')
        await policy.check('manual', true)
        assert.equal(window.isDestroyed(), false)
        assert.equal(await contents.executeJavaScript("document.getElementById('error').hidden"), true)
        const snapshot = await contents.executeJavaScript(`({
          title: document.getElementById('title').textContent, detail: document.getElementById('detail').textContent,
          status: document.getElementById('status').textContent, version: document.getElementById('version').textContent,
          buttons: [...document.querySelectorAll('button')].filter(button => button.getClientRects().length > 0).map(button => button.textContent),
        })`)
        assert.deepEqual(snapshot, JSON.parse(await readFile(new URL('../expected/mandatory-update-zh.json', import.meta.url), 'utf8')))
        await contents.executeJavaScript("document.getElementById('later').click()")
        await until(`document.getElementById('update').textContent === ${JSON.stringify(messages.mandatoryContinue)} && !document.getElementById('update').disabled`)
        assert.equal(f.installations.length, 0)
        let capture
        try { capture = await captureSurface.capturePage() }
        catch (error) { screenshot = { captured: false, reason: String(error) } }
        if (capture !== undefined) {
          await writeFile(join(root, 'mandatory-update.png'), capture.toPNG())
          screenshot = { captured: true }
        }
        const restartRequested = Promise.withResolvers()
        f.restart(async () => { restartRequested.resolve(); return false })
        await contents.executeJavaScript("document.getElementById('update').click()")
        await restartRequested.promise
        await until("!document.getElementById('update').disabled")
        assert.equal(f.installations.length, 0)
        assert.equal(policy.state.blocking, true)
        f.restart(async () => { throw new DesktopUpdatePreparationError('stop-failed', resolveDesktopLocale('zh-CN').messages.updateStopFailed,
          'exit 0; shutdown acknowledged false') })
        await contents.executeJavaScript("document.getElementById('update').click()")
        await until("!document.getElementById('technical-details').hidden && !document.getElementById('update').disabled")
        assert.equal(await contents.executeJavaScript("document.getElementById('technical-details').open"), false)
        for (const expanded of [false, true]) {
          if (expanded) {
            assert.equal(await contents.executeJavaScript("document.getElementById('technical-details-label').click(); document.getElementById('technical-details').open"), true)
          }
          const name = expanded ? 'mandatory-error-expanded.png' : 'mandatory-error-collapsed.png'
          await writeFile(join(root, name), (await captureSurface.capturePage()).toPNG())
          dialogScreenshots.push(name)
        }
        assert.equal(policy.state.blocking, true)
        assert.equal(f.installations.length, 0)
        server.policy('clear')
        const closed = process.platform === 'win32' ? undefined : once(contents, 'destroyed')
        await policy.check('manual', true)
        if (closed) { await closed; assert.equal(contents.isDestroyed(), true) }
        else {
          const deadline = Date.now() + 10000
          while (!contents.detached && Date.now() < deadline) await delay(20)
          assert.equal(contents.detached, true)
        }
        assert.equal(parent.isDestroyed(), false)
      } finally {
        server.release()
        parent.destroy()
        modal.dispose()
        await policy.dispose()
        shell.openExternal = originalOpen
        clipboard.writeText = originalCopy
        clipboard.readText = originalRead
        protocol.unhandle('dsh-app')
      }
    })
    assert.deepEqual(server.failures, [])
    console.log(`LOCAL_UPDATER_RESULT=${JSON.stringify({ cases, presentations, actualElectron: process.versions.electron,
      actualTransport: 'DesktopUpdateHttpExecutor (ElectronHttpExecutor)', installerExecuted: false, screenshot, dialogCaptureFailures, requests: server.requests.length })}`)
    await writeFile(join(root, 'result.json'), `${JSON.stringify({ cases, presentations, installerExecuted: false, screenshot, dialogScreenshots, dialogCaptureFailures }, null, 2)}\n`)
  } finally {
    for (const f of fixtures) f.coordinator.dispose()
    await server.close()
  }
}

main().then(() => app.exit(0), error => { console.error(error); app.exit(1) })
