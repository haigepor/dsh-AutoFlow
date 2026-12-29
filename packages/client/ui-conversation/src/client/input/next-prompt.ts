/**
 * Next-message guesses: the one way another plugin offers the empty composer
 * a line to fill with Tab.
 *
 * The composer cannot read the plugin that knows the guess — that plugin may
 * not even exist for a given deployment — so the writer pushes here and the
 * bar reads its own session's store, exactly as composer blocks do. The
 * registry holds display data and consumption only: the guess never enters the
 * draft until the user takes it.
 */

import { createSnapshotStore, type SnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { NextPrompt, NextPrompts } from '../contract/next-prompt.ts'

/** The per-session next-prompt registry (one instance per plugin fiber). */
export class NextPromptRegistry implements NextPrompts {
  private readonly stores = new Map<SessionId, SnapshotStore<NextPrompt | undefined>>()

  /** @inheritdoc */
  set(sessionId: SessionId, prompt: NextPrompt | undefined): void {
    const store = this.storeFor(sessionId)
    const current = store.getSnapshot()
    if (current === undefined && prompt === undefined) return
    // A republished guess for the same turn changes nothing; a guess for a
    // later turn replaces whatever the box still shows.
    if (current !== undefined && prompt !== undefined
      && current.turn === prompt.turn && current.message === prompt.message) return
    store.set(prompt)
  }

  /** @inheritdoc */
  storeFor(sessionId: SessionId): SnapshotStore<NextPrompt | undefined> {
    const existing = this.stores.get(sessionId)
    if (existing !== undefined) return existing
    const created = createSnapshotStore<NextPrompt | undefined>(undefined)
    this.stores.set(sessionId, created)
    return created
  }

  /** @inheritdoc */
  take(sessionId: SessionId): string | null {
    const store = this.stores.get(sessionId)
    const current = store?.getSnapshot()
    if (store === undefined || current === undefined) return null
    // Keep the current turn's guess in the store: InputBar hides it while the
    // draft is non-empty, and clearing the draft restores it until turn/start clears it.
    return current.message
  }

  /** @inheritdoc */
  forget(sessionId: SessionId): void {
    this.stores.delete(sessionId)
  }
}
