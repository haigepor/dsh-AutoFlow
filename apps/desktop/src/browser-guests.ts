/** Main-process ownership and fixed isolation policy for Sidebar webview guests. */
import { randomUUID } from 'node:crypto'
import { app, session, type BrowserWindow, type Session, type WebContents } from 'electron'
import type { DesktopBrowserLeaseId, DesktopBrowserOpenRequest, DesktopBrowserReservation } from '@deepseek-ai/dsh-client-ui-sidebar-browser/types'
import { DESKTOP_IPC } from './ipc.ts'

/** Structured guest event notice captured during agent interactions (e.g. target=_blank or blocked download). */
export interface BrowserGuestNotice {
  readonly kind: 'new-tab' | 'download-blocked'
  readonly timestamp: number
  readonly url?: string
  readonly filename?: string
}

interface GuestLease {
  readonly owner: WebContents
  readonly partition: string
  readonly sessionId?: string
  attached: boolean
  attachedAt: number
  guest?: WebContents
  releaseInput?: () => void
  readonly notices: BrowserGuestNotice[]
}

/** One active attached Sidebar Browser guest resolved by session or fallback recency. */
export interface ActiveBrowserGuest {
  readonly lease: DesktopBrowserLeaseId
  readonly sessionId?: string
  readonly guest: WebContents
}

/** Owns workspace storage partitions independently from individual tab guests. */
export class DesktopBrowserGuests {
  private readonly partitions = new Map<string, string>()
  private readonly leases = new Map<DesktopBrowserLeaseId, GuestLease>()
  private readonly attachWaiters = new Set<{ sessionId?: string; resolve: (active: ActiveBrowserGuest) => void }>()

  /** @param hostUrl - current authenticated DSH Host, which guests cannot request. */
  constructor(private readonly hostUrl: () => string | undefined) {}

  /**
   * Reserve one guest in a workspace's process-lifetime partition.
   * @param owner - authenticated primary application WebContents.
   * @param workspace - workspace identity received over IPC.
   * @param sessionId - optional owning conversation session identity.
   * @returns opaque lease and the partition approved for it.
   */
  acquire(owner: WebContents, workspace: unknown, sessionId?: unknown): DesktopBrowserReservation {
    if (typeof workspace !== 'string' || workspace.length === 0 || workspace.length > 4096) {
      throw new Error('desktop browser: a workspace storage identity is required')
    }
    const resolvedSessionId = typeof sessionId === 'string' && sessionId.length > 0 && sessionId.length <= 256
      ? sessionId : undefined
    let partition = this.partitions.get(workspace)
    if (partition === undefined) {
      partition = `dsh-sidebar-browser-${randomUUID()}`
      this.configureSession(session.fromPartition(partition))
      this.partitions.set(workspace, partition)
    }
    const lease = randomUUID() as DesktopBrowserLeaseId
    this.leases.set(lease, {
      owner,
      partition,
      ...resolvedSessionId === undefined ? {} : { sessionId: resolvedSessionId },
      attached: false,
      attachedAt: 0,
      notices: [],
    })
    return { lease, partition }
  }

  /**
   * Prefer this session's live guest. Only a guest without an owner session can serve as a fallback.
   * @param sessionId - optional conversation session identity.
   * @returns the active guest entry, or undefined when no Sidebar Browser tab is open.
   */
  activeGuest(sessionId?: string): ActiveBrowserGuest | undefined {
    let sessionMatch: { lease: DesktopBrowserLeaseId; entry: GuestLease } | undefined
    let anyMatch: { lease: DesktopBrowserLeaseId; entry: GuestLease } | undefined
    for (const [lease, entry] of this.leases) {
      if (entry.guest === undefined || entry.guest.isDestroyed()) continue
      if (sessionId !== undefined && entry.sessionId === sessionId) {
        if (sessionMatch === undefined || entry.attachedAt >= sessionMatch.entry.attachedAt) {
          sessionMatch = { lease, entry }
        }
      }
      if ((sessionId === undefined || entry.sessionId === undefined)
          && (anyMatch === undefined || entry.attachedAt >= anyMatch.entry.attachedAt)) {
        anyMatch = { lease, entry }
      }
    }
    const picked = sessionMatch ?? anyMatch
    if (picked === undefined || picked.entry.guest === undefined) return undefined
    return {
      lease: picked.lease,
      ...picked.entry.sessionId === undefined ? {} : { sessionId: picked.entry.sessionId },
      guest: picked.entry.guest,
    }
  }

  /**
   * List live attached guests, optionally narrowed to one session.
   * @param sessionId - optional conversation session filter.
   * @returns active guests sorted from newest to oldest.
   */
  listGuests(sessionId?: string): ActiveBrowserGuest[] {
    const rows: { attachedAt: number; item: ActiveBrowserGuest }[] = []
    for (const [lease, entry] of this.leases) {
      if (entry.guest === undefined || entry.guest.isDestroyed()) continue
      if (sessionId !== undefined && entry.sessionId !== undefined && entry.sessionId !== sessionId) continue
      rows.push({
        attachedAt: entry.attachedAt,
        item: {
          lease,
          ...entry.sessionId === undefined ? {} : { sessionId: entry.sessionId },
          guest: entry.guest,
        },
      })
    }
    return rows.sort((a, b) => b.attachedAt - a.attachedAt).map(row => row.item)
  }

  /**
   * Promote an existing live guest to the active target for subsequent agent commands.
   * @param lease - lease identity returned by `listGuests`.
   * @returns the promoted guest entry, or undefined if not found or already destroyed.
   */
  selectGuest(lease: DesktopBrowserLeaseId): ActiveBrowserGuest | undefined {
    const entry = this.leases.get(lease)
    if (entry === undefined || entry.guest === undefined || entry.guest.isDestroyed()) return undefined
    entry.attachedAt = Date.now()
    return {
      lease,
      ...entry.sessionId === undefined ? {} : { sessionId: entry.sessionId },
      guest: entry.guest,
    }
  }

  /**
   * Look up a specific live guest by lease identity without changing recency order.
   * @param lease - lease identity issued by `acquire`.
   * @returns the live guest entry, or undefined if not attached or already destroyed.
   */
  getGuest(lease: DesktopBrowserLeaseId): ActiveBrowserGuest | undefined {
    const entry = this.leases.get(lease)
    if (entry === undefined || entry.guest === undefined || entry.guest.isDestroyed()) return undefined
    return {
      lease,
      ...entry.sessionId === undefined ? {} : { sessionId: entry.sessionId },
      guest: entry.guest,
    }
  }

  /**
   * Drain recorded guest notices (popups, blocked downloads) captured on or after `since`.
   * @param lease - lease identity.
   * @param since - epoch timestamp floor in milliseconds.
   * @returns notices captured since `since`.
   */
  consumeNotices(lease: DesktopBrowserLeaseId, since: number): BrowserGuestNotice[] {
    const entry = this.leases.get(lease)
    if (entry === undefined || entry.notices.length === 0) return []
    const matched = entry.notices.filter(item => item.timestamp >= since)
    entry.notices.length = 0
    return matched
  }

  /**
   * Close a live Sidebar Browser guest by lease identity.
   * @param lease - lease identity returned by `listGuests`.
   * @returns true when a live guest was found and closed.
   */
  async closeGuest(lease: DesktopBrowserLeaseId): Promise<boolean> {
    const entry = this.leases.get(lease)
    if (entry === undefined) return false
    await this.release(entry.owner, lease)
    return true
  }

  /**
   * Wait for the next guest attachment matching `sessionId` (or any guest when omitted).
   * @param sessionId - optional conversation session filter.
   * @param timeoutMs - maximum wait duration in milliseconds.
   * @returns the newly attached guest, or rejects on timeout.
   */
  waitForGuest(sessionId: string | undefined, timeoutMs: number): Promise<ActiveBrowserGuest> {
    return new Promise((resolve, reject) => {
      const waiter = {
        ...sessionId === undefined ? {} : { sessionId },
        resolve: (active: ActiveBrowserGuest) => {
          clearTimeout(timer)
          this.attachWaiters.delete(waiter)
          resolve(active)
        },
      }
      const timer = setTimeout(() => {
        this.attachWaiters.delete(waiter)
        reject(new Error('Timed out waiting for the built-in Sidebar Browser tab to open'))
      }, timeoutMs)
      timer.unref()
      this.attachWaiters.add(waiter)
    })
  }

  /**
   * Verify whether a URL is permitted by the Sidebar Browser guest navigation policy.
   * @param value - target URL string.
   * @returns true for non-credential HTTP(S) URLs outside the authenticated DSH Host.
   */
  isAllowedUrl(value: string): boolean {
    return this.allowedNavigation(value)
  }

  /**
   * Release only a lease issued to this application window; workspace storage survives.
   * @param owner - authenticated IPC sender.
   * @param id - lease received over IPC.
   */
  async release(owner: WebContents, id: unknown): Promise<void> {
    if (typeof id !== 'string') throw new Error('desktop browser: invalid guest lease')
    const key = id as DesktopBrowserLeaseId
    const lease = this.leases.get(key)
    if (lease === undefined) return
    if (lease.owner !== owner) throw new Error('desktop browser: guest belongs to another window')
    lease.releaseInput?.()
    this.leases.delete(key)
    const guest = lease.guest
    if (guest !== undefined && !guest.isDestroyed()) {
      try { if (guest.debugger.isAttached()) guest.debugger.detach() } catch (_detachError) { /* Guest is closing. */ }
      const destroyed = new Promise<void>((resolve) => { guest.once('destroyed', resolve) })
      guest.close({ waitForBeforeUnload: false })
      await destroyed
    }
  }

  /**
   * Install attachment checks before the application document can create a webview.
   * @param window - primary application window.
   * @param attachInput - attaches native input after guest ownership is verified and returns its disposer.
   */
  bind(window: BrowserWindow, attachInput: (guest: WebContents, name: DesktopBrowserLeaseId) => () => void): void {
    const owner = window.webContents
    owner.on('will-attach-webview', (event, preferences, params) => {
      const id = typeof params.src === 'string' && params.src.startsWith('about:blank#')
        ? params.src.slice('about:blank#'.length) : ''
      const lease = this.leases.get(id as DesktopBrowserLeaseId)
      if (lease === undefined || lease.owner !== owner || lease.attached || params.partition !== lease.partition) {
        event.preventDefault()
        return
      }
      lease.attached = true
      // Keep Electron's allowpopups dispatch flag; the guest handler still denies native windows.
      for (const key of Object.keys(preferences)) {
        if (key !== 'disablePopups') Reflect.deleteProperty(preferences, key)
      }
      Object.assign(preferences, {
        partition: lease.partition,
        nodeIntegration: false, nodeIntegrationInWorker: false, nodeIntegrationInSubFrames: false,
        contextIsolation: true, sandbox: true, webSecurity: true, allowRunningInsecureContent: false,
        webviewTag: false, plugins: false, navigateOnDragDrop: false, disableDialogs: true,
        devTools: !app.isPackaged,
      })
      params.httpreferrer = ''
    })
    owner.on('did-attach-webview', (_event, guest) => {
      let attachedLease: DesktopBrowserLeaseId | undefined
      // The first document is an inert about:blank carrying the approved lease.
      // Bind on the main-process event before the renderer can navigate the ready guest.
      guest.once('dom-ready', () => {
        const url = guest.getURL()
        const id = (url.startsWith('about:blank#') ? url.slice('about:blank#'.length) : '') as DesktopBrowserLeaseId
        const lease = this.leases.get(id)
        if (lease === undefined || lease.owner !== owner || lease.guest !== undefined) {
          guest.close({ waitForBeforeUnload: false })
          return
        }
        lease.guest = guest
        lease.attachedAt = Date.now()
        attachedLease = id
        lease.releaseInput = attachInput(guest, id)
        const active: ActiveBrowserGuest = {
          lease: id,
          ...lease.sessionId === undefined ? {} : { sessionId: lease.sessionId },
          guest,
        }
        for (const waiter of [...this.attachWaiters]) {
          if (waiter.sessionId === undefined || lease.sessionId === undefined || waiter.sessionId === lease.sessionId) {
            waiter.resolve(active)
          }
        }
        guest.once('destroyed', () => {
          try { if (guest.debugger.isAttached()) guest.debugger.detach() } catch (_detachError) { /* Already torn down. */ }
          lease.releaseInput?.()
          this.leases.delete(id)
        })
      })
      guest.setWindowOpenHandler(({ url, postBody }) => {
        const lease = attachedLease === undefined ? undefined : this.leases.get(attachedLease)
        if (attachedLease !== undefined && lease?.guest === guest && lease.owner === owner && !owner.isDestroyed()
          && postBody === undefined && this.allowedNavigation(url)) {
          const href = new URL(url).href
          this.pushNotice(lease, { kind: 'new-tab', timestamp: Date.now(), url: href })
          const request: DesktopBrowserOpenRequest = { lease: attachedLease, url: href }
          owner.send(DESKTOP_IPC.browserOpenRequested, request)
        }
        return { action: 'deny' }
      })
      guest.on('will-frame-navigate', (event) => {
        if (event.isMainFrame && !this.allowedNavigation(event.url)) event.preventDefault()
      })
      guest.on('will-redirect', (event, url, _inPlace, mainFrame) => {
        if (mainFrame && !this.allowedNavigation(url)) event.preventDefault()
      })
      guest.on('will-attach-webview', (event) => { event.preventDefault() })
      guest.on('login', (event, _details, _authInfo, callback) => { event.preventDefault(); callback() })
    })
    const releaseAll = (): void => {
      for (const [id, lease] of this.leases) {
        if (lease.owner === owner) void this.release(owner, id).catch((error: unknown) => { console.error(error) })
      }
    }
    owner.on('did-start-navigation', (_event, _url, inPlace, mainFrame) => {
      if (mainFrame && !inPlace) releaseAll()
    })
    owner.on('render-process-gone', releaseAll)
    owner.once('destroyed', releaseAll)
  }

  private configureSession(browserSession: Session): void {
    browserSession.setPermissionRequestHandler((_contents, _permission, callback) => { callback(false) })
    browserSession.setPermissionCheckHandler(() => false)
    browserSession.setDevicePermissionHandler(() => false)
    browserSession.setDisplayMediaRequestHandler((_request, callback) => { callback({}) })
    browserSession.on('will-download', (event, item, webContents) => {
      for (const entry of this.leases.values()) {
        if (entry.guest === webContents) {
          this.pushNotice(entry, {
            kind: 'download-blocked',
            timestamp: Date.now(),
            filename: item.getFilename(),
            url: item.getURL(),
          })
          break
        }
      }
      event.preventDefault()
    })
    browserSession.webRequest.onBeforeRequest((details, callback) => {
      const url = new URL(details.url)
      const network = ['http:', 'https:', 'ws:', 'wss:'].includes(url.protocol)
      callback({ cancel: network
        ? url.username !== '' || url.password !== '' || this.isApplicationHost(url)
        : !['about:', 'data:', 'blob:'].includes(url.protocol) })
    })
  }

  private pushNotice(lease: GuestLease, notice: BrowserGuestNotice): void {
    lease.notices.push(notice)
    if (lease.notices.length > 20) lease.notices.splice(0, lease.notices.length - 20)
  }

  private allowedNavigation(value: string): boolean {
    if (!URL.canParse(value)) return false
    const url = new URL(value)
    return ['http:', 'https:'].includes(url.protocol) && url.username === '' && url.password === ''
      && !this.isApplicationHost(url)
  }

  private isApplicationHost(url: URL): boolean {
    const value = this.hostUrl()
    if (value === undefined) return false
    const host = new URL(value)
    return url.port === host.port
      && (url.hostname === host.hostname || ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname))
  }
}
