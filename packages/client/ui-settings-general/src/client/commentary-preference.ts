/**
 * Accepted switch state for the shipped turn-commentary guidance.
 *
 * The value lives in the Host settings document under the guidance entry;
 * this class exposes it to the renderer as one observable fact and owns the
 * ordered write.
 */

/** The slice of a Host form this preference reads and writes. */
interface CommentaryForm {
  getSnapshot(): { readonly value?: { readonly enabled?: boolean } | undefined }
  subscribe(listener: () => void): () => void
  set(field: string, value: unknown): Promise<boolean>
}

/** Shared preference for the General Settings row. */
export class CommentaryPreference {
  /** Whether the guidance reaches Agents; a Host that never answered keeps it on. */
  readonly enabled = {
    getSnapshot: (): boolean => this.form.getSnapshot().value?.enabled ?? true,
    subscribe: (listener: () => void): (() => void) => {
      let previous = this.enabled.getSnapshot()
      return this.form.subscribe(() => {
        const next = this.enabled.getSnapshot()
        if (next === previous) return
        previous = next
        listener()
      })
    },
  }

  /**
   * @param form - settings-owned form for the guidance entry.
   */
  constructor(private readonly form: CommentaryForm) {}

  /**
   * Persist the switch through the Host form queue.
   * @param enabled - requested state for the guidance.
   * @returns settlement after Host acceptance; rejects after a refused write recovers.
   */
  async setEnabled(enabled: boolean): Promise<void> {
    if (!await this.form.set('enabled', enabled)) throw new Error('Commentary guidance was not saved')
  }
}
