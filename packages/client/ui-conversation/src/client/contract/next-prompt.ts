/** The next-message guess an empty composer shows in place of its placeholder. */
import type { SnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { SessionId } from '@deepseek-ai/dsh-session/types'

/** One turn's guess at the message the user is most likely to send next. */
export interface NextPrompt {
  /** One line the composer shows; the writer owns its language and wording. */
  readonly message: string
  /** Turn the guess belongs to, so a guess from an earlier turn is never shown. */
  readonly turn: number
}

/**
 * The per-session next-prompt registry other plugins reach through
 * `ctx.conversation.nextPrompt`. A guess enters the registry as data only: the
 * composer renders it while its draft is empty and types it on Tab, so the
 * writer never touches the editor, the input machine, or the submission path.
 */
export interface NextPrompts {
  /**
   * Publish or clear one Session's guess.
   * @param sessionId - Session whose composer shows the guess.
   * @param prompt - Guess to show, or undefined to clear it.
   */
  set(sessionId: SessionId, prompt: NextPrompt | undefined): void
  /**
   * Resolve the observable guess for one Session.
   * @param sessionId - Session to observe.
   * @returns Identity-stable store; the same reference until the guess changes.
   */
  storeFor(sessionId: SessionId): SnapshotStore<NextPrompt | undefined>
  /**
   * Read this Session's active guess for the Tab gesture without expiring it before the next turn.
   * @param sessionId - Session whose guess is read.
   * @returns The message the guess holds, or null when it holds none.
   */
  take(sessionId: SessionId): string | null
  /**
   * Drop one Session's store.
   * @param sessionId - Session being released.
   */
  forget(sessionId: SessionId): void
}
