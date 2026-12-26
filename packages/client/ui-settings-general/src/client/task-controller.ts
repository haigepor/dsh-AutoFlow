/** One application-level inbox observes live Host results and confirmed reading positions. */
import type { Context } from '@deepseek-ai/cordis'
import { createSnapshotStore, type SnapshotStore } from '@deepseek-ai/dsh-client-store'
import type {} from '@deepseek-ai/dsh-client-ui-workspace/client'
import type {} from '@deepseek-ai/dsh-client-ui-layout/client'
import type { TaskNotice } from '@deepseek-ai/dsh-client-ui-session-status/client'
import type { TaskAttention, TaskAttentionBridge, TaskSoundChoice, TaskSoundPreset } from '../types.ts'
import { acknowledge, defaults, put, restore, type Entry, type Preferences } from './task-inbox.ts'
import { describe, type CopyKey } from './task-copy.ts'
import {
  playWebTaskSound,
  resolveTaskSound,
  resolveTestTaskSound,
  stopWebTaskSound,
} from './task-sound.ts'

const storageKey = 'dsh.desktop.task-inbox.v1'
const focused = (): boolean => document.visibilityState === 'visible' && document.hasFocus()
const panelToSource: Readonly<Record<string, Entry['source']>> = {
  'visual-curator-page': 'curator',
  'afp-workbench': 'afp',
}

function mintNoticeId(): string {
  const bytes = new Uint8Array(16)
  globalThis.crypto.getRandomValues(bytes)
  bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x40
  bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80
  const hex = Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}

interface State {
  prefs: Preferences
  entries: Entry[]
  open: boolean
  error?: CopyKey | undefined
  feedback?: string | undefined
  native: boolean
}

interface TaskController {
  hooks: { inbox: SnapshotStore<State> }
  show(): void
  close(): void
  dismiss(): void
  select(id: string): void
  mark(ids: string[]): void
  preferences(prefs: Preferences): void
  previewSound(choice: TaskSoundChoice): void
  test(): void
}

/**
 * Follow task notices and keep settings, banners and unread counts in sync.
 * @param ctx - owner client with active session and navigation services.
 * @param t - task dictionary.
 * @returns a shared observable and commands for settings, the sidebar and the overlay.
 */
export function createTaskController(ctx: Context, t: (key: CopyKey) => string): TaskController {
  const bridge = (window as Window & { dshDesktop?: { taskAttention?: TaskAttentionBridge } }).dshDesktop?.taskAttention
  const status = ctx.uiSession.sessionStatus
  const policy = status.taskPolicy
  const initial: State = { prefs: defaults, entries: [], open: false, native: !!bridge }
  let restoredFromStorage = false
  if (bridge) {
    try {
      const raw = localStorage.getItem(storageKey)
      if (raw !== null) {
        Object.assign(initial, restore(raw))
        restoredFromStorage = true
      }
    } catch (error) { initial.error = 'storage'; console.warn('Task notifications: unreadable preferences', error) }
  }
  const store = createSnapshotStore<State>(initial, { flush: 'sync' })
  if (bridge && restoredFromStorage) {
    // Persist the startup unread reset so stale badges never survive across desktop restarts.
    try { localStorage.setItem(storageKey, JSON.stringify({ prefs: initial.prefs, entries: initial.entries })) }
    catch (error) { console.warn('Task inbox storage reset unavailable', error) }
  }
  const get = (): State => store.getSnapshot()
  const pending = new Set<string>()
  let timer: ReturnType<typeof setTimeout> | undefined
  let active = true
  const patch = (changes: Partial<State>): void => { if (active) store.set({ ...get(), ...changes }) }
  const present = async (banner?: TaskAttention['banner'], sound?: TaskSoundPreset): Promise<void> => {
    if (!bridge || !active) return
    const { prefs, entries } = get()
    const unread = entries.filter(item => item.unread)
    // Background commands can have inbox entries, but belong to the parent task on the taskbar.
    const count = unread.filter(item => item.source !== 'job').length
    const cardIds = prefs.banners
      ? unread.filter(item => prefs.enabled[item.source] && policy.classify(item).card).map(item => item.id)
      : []
    try {
      const ok = await bridge.present({ count, cardIds, badge: prefs.badge, description: `${count} ${t('unread')}`,
        center: t('center'), ...(sound ? { sound } : {}), ...(banner ? { banner } : {}) })
      if (!ok) patch({ error: 'unavailable' })
      else if (banner?.test) patch({ feedback: t('sent'), error: undefined })
    } catch (error) {
      console.warn('Desktop task attention unavailable', error)
      patch({ error: 'unavailable' })
    }
  }
  const save = (entries: Entry[], prefs = get().prefs): void => {
    if (entries === get().entries && prefs === get().prefs) return
    patch({ entries, prefs })
    if (bridge) {
      try { localStorage.setItem(storageKey, JSON.stringify({ prefs, entries })) }
      catch (error) { patch({ error: 'storage' }); console.warn('Task inbox storage unavailable', error) }
    }
    void present()
  }
  const read = (ids: ReadonlySet<string>): void => { save(acknowledge(get().entries, ids)) }
  const flush = (): void => {
    timer = undefined
    const { prefs, entries } = get()
    const batch = entries.filter(item => item.unread && pending.has(item.id) && prefs.enabled[item.source])
      .map(item => ({ item, level: policy.classify(item) }))
      .sort((a, b) => b.level.priority - a.level.priority)
    pending.clear()
    const first = batch[0]
    if (!first) return
    const isFocused = focused()
    const sound = resolveTaskSound(prefs, first.level.scenario, isFocused)
    const cards = prefs.banners ? batch.filter(entry => entry.level.card) : []
    if (isFocused || !bridge) {
      if (sound) void playWebTaskSound(sound)
      if (isFocused && cards.length) patch({ feedback: prefs.private ? t('update') : describe(t, first.item) })
      return
    }
    if (!cards.length && sound) void present(undefined, sound)
    for (const { item } of cards) {
      const source = item.source === 'interaction' ? 'session' : item.source
      const action = source === 'afp' || source === 'curator' ? 'openTask' : 'openSession'
      void present({
        id: item.id, test: false, close: t('close'),
        title: prefs.private ? t('center') : t(source),
        body: prefs.private ? t('update') : describe(t, item),
        action: prefs.private ? t('view') : t(action),
      }, item === first.item && sound ? sound : undefined)
    }
  }
  const isPluginSubsession = (sessionId: Entry['sessionId']): boolean => {
    if (!sessionId) return false
    const values = ctx.sessions.list.getSnapshot().byId[sessionId]?.projectionValues
    return policy.isInternal((values as { agentPreset?: unknown } | undefined)?.agentPreset)
  }
  const receive = (item: Entry, live: boolean): void => {
    const { prefs, entries } = get()
    if (!prefs.enabled[item.source]) return
    if (item.source !== 'afp' && item.source !== 'curator' && isPluginSubsession(item.sessionId)) return
    const next = put(entries, item)
    if (next === entries) return
    save(next)
    if (!live || (!prefs.banners && !prefs.sound) || !item.unread) return
    pending.add(item.id)
    timer ??= setTimeout(flush, 250)
  }

  const seen = (notice: Pick<TaskNotice, 'turn' | 'sessionId'>): boolean => {
    if (!notice.sessionId || !notice.turn) return false
    const record = status.reading.state.getSnapshot().items[notice.sessionId]
    return !!record && record.readTurn >= notice.turn
  }
  const activePanelSource = (): Entry['source'] | undefined => {
    if (!focused()) return undefined
    const panelId = ctx.layout.panelInfo.getSnapshot().activePanelId
    return panelId === null ? undefined : panelToSource[panelId]
  }
  const viewingSession = (id: NonNullable<Entry['sessionId']>): boolean => {
    if (!focused() || ctx.layout.panelInfo.getSnapshot().activePanelId !== null) return false
    return !!ctx.sessions.list.getSnapshot().byId[id]?.retainedBy.mainView
  }
  const isNoticeViewed = (item: Pick<Entry, 'source' | 'sessionId' | 'turn'>): boolean => {
    if (item.source === 'curator' || item.source === 'afp') {
      return activePanelSource() === item.source || (!!item.sessionId && viewingSession(item.sessionId))
    }
    if (!item.sessionId) return false
    if (item.source === 'interaction' || item.source === 'job') return viewingSession(item.sessionId)
    return seen(item) || viewingSession(item.sessionId)
  }
  const reconcile = (): void => {
    const { entries } = get()
    const requests = ctx.uiSession.pendingInteractions.getSnapshot()
    const remaining = entries.filter(item => item.source !== 'interaction'
      || (item.sessionId && requests.get(item.sessionId)?.key === item.target))
    if (remaining.length !== entries.length) save(remaining)
    for (const request of requests.values()) {
      if (!policy.isRequest(request.kind)
        || isPluginSubsession(request.sessionId)
        || get().entries.some(item => item.source === 'interaction' && item.target === request.key)) continue
      receive({ source: 'interaction', sessionId: request.sessionId, target: request.key, operation: request.kind,
        id: mintNoticeId(), outcome: 'pending', time: Date.now(), unread: !viewingSession(request.sessionId) }, true)
    }
    const listSnapshot = ctx.sessions.list.getSnapshot()
    const hasLoadedSessions = Object.keys(listSnapshot.byId).length > 0
    const ids = new Set<string>()
    for (const item of get().entries) {
      if (!item.unread) continue
      const orphanedSession = hasLoadedSessions
        && (item.source === 'session' || item.source === 'automation' || item.source === 'job')
        && item.sessionId !== undefined
        && !listSnapshot.byId[item.sessionId]
      if (orphanedSession || isNoticeViewed(item)) ids.add(item.id)
    }
    read(ids)
  }
  const open = (id: string): void => {
    const item = get().entries.find(entry => entry.id === id)
    if (!item) { patch({ open: true }); return }
    if (item.source === 'afp' || item.source === 'curator') {
      const event = new CustomEvent('dsh:open-task-result', { cancelable: true,
        detail: { source: item.source, operation: item.operation, target: item.target } })
      if (window.dispatchEvent(event)) { patch({ open: true, error: 'missing' }); return }
    } else if (item.sessionId && ctx.sessions.list.getSnapshot().byId[item.sessionId]) {
      ctx.uiWorkspace.openSession(item.sessionId)
    } else { patch({ open: true, error: 'missing' }); return }
    patch({ open: false, error: undefined })
    read(new Set([item.id]))
  }
  const onViewed = (event: Event): void => {
    if (!(event instanceof CustomEvent) || !event.detail || typeof event.detail !== 'object') return
    const detail = event.detail as { source?: unknown; target?: unknown }
    if (detail.source !== 'curator' && detail.source !== 'afp') return
    const target = typeof detail.target === 'string' ? detail.target : undefined
    const ids = new Set<string>()
    for (const item of get().entries) {
      if (item.unread && item.source === detail.source && (target === undefined || item.target === target)) {
        ids.add(item.id)
      }
    }
    if (ids.size > 0) read(ids)
  }
  ctx.effect(() => {
    const stop = bridge?.subscribe(open)
    const releaseRead = status.reading.state.subscribe(reconcile)
    const releasePending = ctx.uiSession.pendingInteractions.subscribe(reconcile)
    const releaseList = ctx.sessions.list.subscribe(reconcile)
    const releasePanel = ctx.layout.panelInfo.subscribe(reconcile)
    window.addEventListener('focus', reconcile)
    window.addEventListener('pointerdown', reconcile, { capture: true, passive: true })
    document.addEventListener('visibilitychange', reconcile)
    window.addEventListener('dsh:task-result-viewed', onViewed)
    void present()
    reconcile()
    return () => {
      active = false
      clearTimeout(timer)
      stopWebTaskSound()
      stop?.()
      releaseRead()
      releasePending()
      releaseList()
      releasePanel()
      window.removeEventListener('focus', reconcile)
      window.removeEventListener('pointerdown', reconcile, { capture: true })
      document.removeEventListener('visibilitychange', reconcile)
      window.removeEventListener('dsh:task-result-viewed', onViewed)
    }
  }, 'task notifications: native and reading lifecycle')
  let firstBaseline = true
  status.followTaskNotices(ctx, (frame) => {
    if (!active) return
    if (!frame) { save([]); return }
    const batch = frame.type === 'baseline' ? frame.items : [frame.item]
    const historical = bridge && firstBaseline && frame.type === 'baseline'
    if (frame.type === 'baseline') firstBaseline = false
    for (const item of batch) receive({ ...item, unread: !historical && !isNoticeViewed(item) }, frame.type === 'changed')
  })
  return {
    hooks: { inbox: store },
    show: () => { patch({ open: true }) },
    close: () => { patch({ open: false, error: undefined }) },
    dismiss: () => { patch({ feedback: undefined }) },
    select: open,
    mark: (ids: string[]) => { read(new Set(ids)) },
    preferences: (prefs: Preferences) => { save(get().entries, prefs) },
    previewSound: (choice: TaskSoundChoice) => { void playWebTaskSound(choice) },
    test: () => {
      const sound = resolveTestTaskSound(get().prefs)
      if (bridge) {
        void present({
          title: t('center'), body: t('testBody'), action: t('openCenter'), test: true, id: 'center', close: t('close'),
        }, sound ?? undefined)
      } else if (sound) {
        void playWebTaskSound(sound)
      }
    },
  }
}
