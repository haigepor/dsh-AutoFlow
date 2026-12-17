/** Host-authoritative Session reading records, kept in memory, and their Remote service. */
import { randomUUID } from 'node:crypto'
import { Context, Service } from '@deepseek-ai/cordis'
import { Remote, RemoteError, TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol'
import type {} from '@deepseek-ai/dsh-jobs'
import type {} from '@deepseek-ai/dsh-api-remote-access'
import type { SessionId } from '@deepseek-ai/dsh-session'
import type {} from '@deepseek-ai/dsh-session-persistence'
import { SessionReadFollower } from './feed.ts'
import type { SessionReadRecord } from './spec.ts'
import type { SessionReadAction, SessionReadFrame, SessionReadState, TaskFrame, TaskNotice, TaskResult } from './types.ts'

export type * from './types.ts'

declare module '@deepseek-ai/cordis' {
  interface Context {
    /** Host owner of the in-memory Session reading records behind the `sessionStatus` Remote namespace. */
    sessionStatus: SessionStatusService
  }
}

const emptyRecord: SessionReadRecord = {
  completedTurn: 0, failed: false, readTurn: 0, manualUnread: false,
}

/** Identify internal Visual Curator / AFP task sub-sessions whose notifications roll up into the parent plugin task. */
function isPluginTaskSubsession(preset: string | undefined, trigger?: string): boolean {
  if (preset !== undefined && (
    preset.startsWith('visual-curator-')
    || preset.startsWith('afp-batch')
    || preset.startsWith('afp-worker')
  )) return true
  if (trigger !== undefined && (trigger.startsWith('visual-curator-') || trigger.startsWith('afp-'))) return true
  return false
}

/** Shared owner reading records; no reading operation changes model history. */
export class SessionStatusService extends TypertRemoteService {
  static inject = ['remoteAccess', 'sessions', 'sessionPersistence', 'typert']

  private readonly records = new Map<SessionId, SessionReadRecord>()
  private readonly results = new Map<string, TaskNotice>()
  private readonly listeners = new Set<SessionReadFollower<TaskFrame>>()
  private readonly triggers = new Map<SessionId, string>()
  private readonly presets = new Map<SessionId, string>()
  private closing = false
  private readonly followers = new Set<SessionReadFollower>()

  /** @param ctx - Host services supplying Session events and metadata. */
  constructor(ctx: Context) {
    super(ctx, 'sessionStatus', { namespace: 'sessionStatus' })
  }

  protected [Service.init](): void {
    this.ctx.effect(() => () => {
      this.closing = true
      for (const follower of this.followers) follower.close()
      this.followers.clear()
      this.records.clear()
      for (const listener of this.listeners) listener.close()
      this.listeners.clear()
      this.results.clear()
      this.triggers.clear()
      this.presets.clear()
    }, 'session-status: close followers and discard records')
    // History recorded before this service started is read: only a turn that
    // ends while it runs can raise a reminder. A `turn/end` replayed from a
    // restored or forked log reaches no listener, so it raises none either.
    this.ctx.on('session/event', (session, event) => {
      if ((event as { type: string }).type === 'agent-preset/selected') {
        const preset = (event as { data?: { agentPreset?: unknown } }).data?.agentPreset
        if (typeof preset === 'string') this.presets.set(session.id, preset)
        return
      }
      if (event.type === 'user/message') {
        const source: string = event.data.source.kind
        if (source === 'user' || !this.triggers.has(session.id)) this.triggers.set(session.id, source)
      }
      if (event.type !== 'turn/end') return
      const trigger = this.triggers.get(session.id)
      this.triggers.delete(session.id)
      const headerPreset = (session.header as { agentPreset?: unknown }).agentPreset
      const preset = this.presets.get(session.id) ?? (typeof headerPreset === 'string' ? headerPreset : undefined)
      const reason = event.data.reason
      if (session.header.origin !== 'subagent' && trigger !== 'tool-jobs' && !isPluginTaskSubsession(preset, trigger)) {
        const outcome = reason.kind === 'aborted' && reason.reason.kind === 'hook' ? 'blocked' : reason.kind
        if (outcome === 'completed' || outcome === 'blocked' || outcome === 'error' || outcome === 'max-tokens') {
          this.recordTask({ source: trigger === 'schedule' ? 'automation' : 'session', operation: 'reply',
            target: session.id, sessionId: session.id, turn: event.data.turn, outcome })
        }
      }
      this.complete(session.id, event.data.turn, event.data.reason.kind === 'error')
    })
    this.ctx.inject(['jobs'], (scope) => {
      scope.jobs.events.subscribe({ owners: 'all' }, (event) => {
        if (event.type !== 'settled' || event.awaited || event.cause !== 'producer') return
        const job = event.job
        if (!job.owner || !['bash', 'pwsh', 'workflow', 'pty-send'].includes(job.kind)) return
        const ownerSession = scope.sessions.get(job.owner)
        if (ownerSession?.header.origin === 'subagent') return
        const ownerHeaderPreset = (ownerSession?.header as { agentPreset?: unknown } | undefined)?.agentPreset
        const ownerPreset = this.presets.get(job.owner) ?? (typeof ownerHeaderPreset === 'string' ? ownerHeaderPreset : undefined)
        if (isPluginTaskSubsession(ownerPreset)) return
        if (job.status !== 'completed' && job.status !== 'failed') return
        this.recordTask({ source: 'job', operation: 'job', target: job.id, sessionId: job.owner,
          outcome: job.status === 'completed' ? 'completed' : 'error' })
      })
    })
  }

  /**
   * Publish an already committed result to owner clients.
   * @param result - business outcome and its stable navigation target.
   */
  recordTask(result: TaskResult): void {
    if (this.closing) return
    const item = { ...result, time: Date.now(), id: randomUUID() }
    const key = result.turn === undefined ? result.source + ':' + result.target : 'turn:' + result.target
    this.results.delete(key)
    this.results.set(key, item)
    if (this.results.size > 200) {
      const oldest = this.results.keys().next().value
      if (oldest !== undefined) this.results.delete(oldest)
    }
    for (const listener of this.listeners) listener.push({ type: 'changed', item })
  }

  /**
   * Follow recent task results without consuming a job's output.
   * @param signal - owner connection lifetime.
   * @returns a bounded baseline and live completions.
   */
  @Remote({ mode: 'stream' })
  async *notifications(signal: AbortSignal): AsyncIterable<TaskFrame> {
    this.assertOpen()
    signal.throwIfAborted()
    const allowed = (item: TaskNotice): boolean => item.sessionId === undefined
      ? this.ctx.remoteAccess.allows({ kind: 'global' })
      : this.ctx.remoteAccess.allows({ kind: 'session', id: item.sessionId })
    const listener = new SessionReadFollower<TaskFrame>()
    const access = this.followAccess(listener, AbortSignal.any([signal, listener.signal]))
    this.listeners.add(listener)
    try {
      yield { type: 'baseline', items: [...this.results.values()].filter(allowed) }
      for await (const frame of listener.read(signal)) {
        if (frame.type === 'changed' && allowed(frame.item)) yield frame
      }
    } finally {
      this.listeners.delete(listener)
      listener.close()
      await access
    }
  }

  /**
   * Update one Session; read positions advance only through Client-observed completions.
   * @param sessionId - Session identity.
   * @param action - Explicit reminder change or automatic read-position acknowledgement.
   * @throws RemoteError when closing, the Session is missing, or its metadata cannot be read.
   */
  @Remote
  async mark(sessionId: SessionId, action: SessionReadAction): Promise<void> {
    this.assertOpen()
    const sessions = this.ctx.sessions
    if (sessions.get(sessionId) === undefined) {
      let exists: boolean
      try {
        exists = await this.ctx.sessionPersistence.stat(sessionId) !== undefined
      } catch (cause) {
        throw this.unavailable(cause)
      }
      this.assertOpen()
      if (!exists) throw new RemoteError('session-status/not-found', 'Session no longer exists', { sessionId })
    }
    const record = this.records.get(sessionId) ?? emptyRecord
    const next = { ...record,
      manualUnread: action.type === 'acknowledge' ? record.manualUnread : action.type === 'unread',
      readTurn: action.type === 'unread' ? record.readTurn
        : Math.max(record.readTurn, Math.min(action.throughTurn, record.completedTurn)) }
    this.records.set(sessionId, next)
    this.publish(sessionId, next)
  }

  /**
   * Follow accessible reading records; every connection starts with a complete baseline.
   * @param signal - generation cancellation.
   * @returns the baseline and whole-record changes, filtered by Session access.
   * @throws RemoteError when the service is closing.
   */
  @Remote({ mode: 'stream' })
  async *follow(signal: AbortSignal): AsyncIterable<SessionReadFrame> {
    this.assertOpen()
    signal.throwIfAborted()
    const allowed = (id: SessionId): boolean => this.ctx.remoteAccess.allows({ kind: 'session', id })
    const follower = new SessionReadFollower()
    const access = this.followAccess(follower, AbortSignal.any([signal, follower.signal]))
    this.followers.add(follower)
    try {
      yield { type: 'baseline', items: [...this.records.entries()]
        .filter(([id]) => allowed(id)).map(([id, record]) => this.view(id, record)) }
      for await (const frame of follower.read(signal)) {
        if (allowed(frame.state.sessionId)) yield frame
      }
    } finally {
      this.followers.delete(follower)
      follower.close()
      await access
    }
  }

  private async followAccess(follower: Pick<SessionReadFollower, 'close'>, signal: AbortSignal): Promise<void> {
    try {
      for await (const frame of this.ctx.remoteAccess.follow(signal)) {
        if (frame.type !== 'baseline') break
      }
    } catch (cause) {
      follower.close(this.unavailable(cause))
    } finally {
      follower.close()
    }
  }

  private assertOpen(): void {
    if (this.closing) throw this.unavailable(new Error('Session status service is closing'))
  }

  private complete(sessionId: SessionId, turn: number, failed: boolean): void {
    const next: SessionReadRecord = { ...(this.records.get(sessionId) ?? emptyRecord), completedTurn: turn, failed }
    this.records.set(sessionId, next)
    this.publish(sessionId, next)
  }

  private view(sessionId: SessionId, record: SessionReadRecord): SessionReadState {
    return { sessionId, completedTurn: record.completedTurn, failed: record.failed,
      readTurn: record.readTurn, manualUnread: record.manualUnread }
  }

  private publish(sessionId: SessionId, record: SessionReadRecord): void {
    const state = this.view(sessionId, record)
    for (const follower of this.followers) follower.push({ type: 'changed', state })
  }

  private unavailable(cause: unknown): RemoteError {
    return new RemoteError('session-status/unavailable', `Reading state could not be updated: ${String(cause)}. Try the operation again; reload the page if synchronization is unavailable.`, {}, { cause })
  }
}

export default SessionStatusService
