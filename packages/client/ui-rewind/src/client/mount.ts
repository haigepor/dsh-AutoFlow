/** Mounts the rewind Remote, the recall action, and the dialog/failure overlay. */
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-api-remotes/client'
import type { ISessions } from '@deepseek-ai/dsh-api-session-controller/client'
import type {} from '@deepseek-ai/dsh-api-session-controller/types'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import type {} from '@deepseek-ai/dsh-client-ui-chat/client'
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-workspace/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { de, en, es, fr, ja, NS, pt, ru, zh } from './locales.ts'
import {
  RecallDialog, RetractAction, type RecallDialogInjected, type RetractActionInjected,
} from './RetractAction.tsx'
import type { RewindTarget } from './RetractAction.tsx'

/** Services the browser half uses. */
export const inject = ['remote', 'slots', 'locale', 'sessions', 'uiWorkspace', 'conversation']

/** Longest wait for the Host to list a just-created child before the recall dialog reports failure. */
const LISTED_TIMEOUT_MS = 10_000

/**
 * Register the browser UI for the Session Controller's `rewind` command.
 * @param ctx - Client plugin lifetime.
 */
export async function mountRewind(ctx: Context): Promise<void> {
  await ctx.inject(['remote.session', 'slots', 'locale', 'sessions', 'uiWorkspace', 'conversation'], registerAction)
}

/**
 * Owns one dialog target and one retraction per Session. A second request for
 * a Session joins the in-flight request instead of asking the Host twice.
 */
class Retraction {
  readonly target = createSnapshotStore<RewindTarget | null>(null)
  readonly revertChanges = createSnapshotStore(false)
  readonly inFlightIds = createSnapshotStore<ReadonlySet<SessionId>>(new Set())
  readonly failure = createSnapshotStore<'tooOld' | 'noTurn' | 'revertUnavailable' | 'failed' | null>(null)
  private closed = false
  private readonly inFlight = new Map<SessionId, Promise<boolean>>()
  private readonly waiting = new Set<() => void>()

  /** @param ctx - Client scope with Remote, Session, Workspace, and input services. */
  constructor(private readonly ctx: Context) {}

  dispose(): void {
    this.closed = true
    this.target.set(null)
    this.failure.set(null)
    for (const release of this.waiting) release()
    this.waiting.clear()
  }

  /** Open the confirmation dialog for one message. */
  request(target: RewindTarget): void {
    if (this.closed) return
    this.failure.set(null)
    this.revertChanges.set(false)
    this.target.set(target)
  }

  /** Close the dialog while no retraction is running. */
  cancel(): void {
    const target = this.target.getSnapshot()
    if (target === null || this.inFlight.has(target.sessionId)) return
    this.target.set(null)
    this.revertChanges.set(false)
    this.failure.set(null)
  }

  /** Update the optional workspace rollback choice. */
  setRevertChanges(value: boolean): void {
    this.revertChanges.set(value)
  }

  /**
   * Retract the dialog target and open its child with the recalled text.
   * @returns whether a child was opened.
   */
  confirm(): Promise<boolean> {
    const target = this.target.getSnapshot()
    if (target === null || this.closed) return Promise.resolve(false)
    const running = this.inFlight.get(target.sessionId)
    if (running !== undefined) return running
    const task = this.run(target, this.revertChanges.getSnapshot()).finally(() => {
      this.inFlight.delete(target.sessionId)
      this.inFlightIds.set(new Set(this.inFlight.keys()))
    })
    this.inFlight.set(target.sessionId, task)
    this.inFlightIds.set(new Set(this.inFlight.keys()))
    return task
  }

  private async run(target: RewindTarget, revertChanges: boolean): Promise<boolean> {
    const { ctx } = this
    const sessions = ctx.sessions as ISessions
    // Read before the Host archives the source, which can remove its list row.
    const title = sessions.list.getSnapshot().byId[target.sessionId]?.title
    this.failure.set(null)
    let result
    try {
      result = await ctx.remote.session.rewind({
        sessionId: target.sessionId,
        retractedUserMessageId: target.messageId,
        revertChanges,
      })
    } catch (error: unknown) {
      if (!this.closed) {
        this.failure.set('failed')
        ctx.logger.error(`rewind: session "${target.sessionId}" request failed`, error)
      }
      return false
    }
    if (this.closed) return false
    if (!result.ok) {
      const code = result.error.code
      this.failure.set(code === 'rewind/too-old'
        ? 'tooOld'
        : code === 'session/fork-unavailable'
          ? 'noTurn'
          : code === 'rewind/revert-unavailable'
            ? 'revertUnavailable'
            : 'failed')
      if (code !== 'rewind/too-old' && code !== 'session/fork-unavailable') {
        ctx.logger.error(`rewind: session "${target.sessionId}" was not rewound`, result.error)
      }
      return false
    }
    const childId = result.value.newSessionId
    if (result.value.sourceArchived === false) {
      await ctx.uiWorkspace.archiveSession(target.sessionId, { stopActivity: true }).catch((error: unknown) => {
        if (!this.closed) ctx.logger.error(`rewind: source "${target.sessionId}" could not be archived`, error)
      })
    }
    if (title !== undefined) {
      const renamed = await ctx.remote.session.rename({ sessionId: childId, title })
      if (this.closed) return false
      if (!renamed.ok) ctx.logger.error(`rewind: child "${childId}" keeps its inherited title`, renamed.error)
    }
    try {
      await this.listed(childId)
      if (this.closed) return false
      const viewed = this.viewed()
      if (viewed !== undefined && viewed !== target.sessionId && viewed !== childId) {
        this.settle(target)
        return true
      }
      ctx.uiWorkspace.openSession(childId, (id) => {
        const binding = sessions.binding(id)
        if (binding === undefined) {
          ctx.logger.warn(`rewind: child "${id}" opened without its composer seat; the recalled text is not restored`)
          return
        }
        const initialized = ctx.conversation.input.requestDraftInitialization(binding, {
          prompt: target.text,
          whenDraftExists: 'replace',
        })
        if (initialized === 'blocked') {
          ctx.logger.warn(`rewind: child "${id}" could not receive the recalled draft`)
          return
        }
        ctx.conversation.input.for(binding.ctx).focus()
      })
    } catch (error: unknown) {
      // The child exists and is listed; retrying would fork the source twice.
      if (!this.closed) {
        ctx.logger.error(`rewind: child "${childId}" was created but could not be opened`, error)
      }
      this.settle(target)
      return true
    }
    this.settle(target)
    return true
  }

  /**
   * Close the dialog only while it still shows this retracted message; a later
   * request for another message owns the dialog now.
   * @param target - the target this retraction started with.
   */
  private settle(target: RewindTarget): void {
    if (this.target.getSnapshot() !== target) return
    this.target.set(null)
    this.revertChanges.set(false)
  }

  /** The Session the main view shows, marked by its `mainView` retention. */
  private viewed(): SessionId | undefined {
    return Object.values((this.ctx.sessions as ISessions).list.getSnapshot().byId)
      .find(row => (row.retainedBy.mainView ?? 0) > 0)?.id
  }

  /**
   * Wait until the Client lists the child, which opening it requires.
   * @param childId - the newly created child.
   * @returns once the list holds the child.
   * @throws when the Host never lists it or this owner is disposed first, so the dialog cannot hang.
   */
  private listed(childId: SessionId): Promise<void> {
    const { list } = this.ctx.sessions as ISessions
    if (list.getSnapshot().byId[childId] !== undefined) return Promise.resolve()
    return new Promise((resolve, reject) => {
      // settle() clears the deadline it arms below, so the handle outlives its creation.
      const deadline: { handle?: ReturnType<typeof setTimeout> } = {}
      let unsubscribe: () => void = () => {}
      const settle = (error?: Error): void => {
        if (deadline.handle !== undefined) clearTimeout(deadline.handle)
        unsubscribe()
        this.waiting.delete(release)
        if (error === undefined) resolve()
        else reject(error)
      }
      const release = (): void => { settle(new Error(`rewind: child "${childId}" closed before it was listed`)) }
      unsubscribe = list.subscribe(() => {
        if (list.getSnapshot().byId[childId] !== undefined) settle()
      })
      deadline.handle = setTimeout(() => {
        settle(new Error(`rewind: child "${childId}" was not listed within ${LISTED_TIMEOUT_MS} ms`))
      }, LISTED_TIMEOUT_MS)
      this.waiting.add(release)
    })
  }
}

/**
 * Register dictionaries, the dialog/failure overlay, and the message action.
 * @param ctx - Client scope with Remote and UI services.
 */
function registerAction(ctx: Context): void {
  ctx.effect(() => ctx.locale.register(NS, { zh, en, ja, es, fr, de, ru, pt }), 'ui-rewind: dictionaries')
  const retraction = new Retraction(ctx)
  ctx.effect(() => () => { retraction.dispose() }, 'ui-rewind: in-flight retractions')
  ctx.effect(() => ctx.slots.inject('shell.overlay', () => ctx.slots.register({
    name: 'shell.overlay', id: 'rewind.dialog', locale: NS,
    inject: (): RecallDialogInjected => ({
      hooks: {
        target: retraction.target,
        revertChanges: retraction.revertChanges,
        inFlightIds: retraction.inFlightIds,
        failure: retraction.failure,
      },
      setRevertChanges: (value) => { retraction.setRevertChanges(value) },
      confirm: () => retraction.confirm(),
      cancel: () => { retraction.cancel() },
    }),
  }, RecallDialog)), 'ui-rewind: dialog overlay')
  ctx.effect(() => ctx.slots.inject('conversation.chat.user-actions', () => ctx.slots.register({
    name: 'conversation.chat.user-actions', id: 'rewind-retract', order: 90, locale: NS,
    inject: (): RetractActionInjected => ({
      hooks: { inFlightIds: retraction.inFlightIds },
      request: (target) => { retraction.request(target) },
    }),
  }, RetractAction)), 'ui-rewind: message action')
}

export type { RewindTarget }
