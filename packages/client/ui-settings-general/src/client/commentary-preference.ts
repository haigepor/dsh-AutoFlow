/** Accepted values and ordered Host writes for commentary and step titles. */

/** The three tiers the Host accepts. */
export type CommentaryDetail = 'concise' | 'standard' | 'detailed'

/** The slice of a Host form this preference reads and writes. */
interface CommentaryForm {
  getSnapshot(): { readonly value: { readonly enabled?: boolean; readonly detail?: string; readonly titleLanguage?: string } | undefined }
  subscribe(listener: () => void): () => void
  set(field: string, value: unknown): Promise<boolean>
}

/** Shared preference for the General Settings rows. */
export class CommentaryPreference {
  /** Whether the guidance reaches Agents; a Host that never answered keeps it on. */
  readonly enabled = {
    getSnapshot: (): boolean => this.form.getSnapshot().value?.enabled ?? true,
    subscribe: (listener: () => void): (() => void) => this.watch(() => this.enabled.getSnapshot(), listener),
  }

  /** How much the opening note says; a Host that never answered keeps the default tier. */
  readonly detail = {
    getSnapshot: (): CommentaryDetail => {
      const value = this.form.getSnapshot().value?.detail
      return value === 'concise' || value === 'detailed' ? value : 'standard'
    },
    subscribe: (listener: () => void): (() => void) => this.watch(() => this.detail.getSnapshot(), listener),
  }

  /** Step headings default to English even when the UI uses another language. */
  readonly titleLanguage = {
    getSnapshot: (): string => this.form.getSnapshot().value?.titleLanguage ?? 'en',
    subscribe: (listener: () => void): (() => void) => this.watch(() => this.titleLanguage.getSnapshot(), listener),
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

  /**
   * Persist the opening-note tier through the same queue.
   * @param detail - requested tier.
   * @returns settlement after Host acceptance; rejects after a refused write recovers.
   */
  async setDetail(detail: CommentaryDetail): Promise<void> {
    if (!await this.form.set('detail', detail)) throw new Error('Commentary detail was not saved')
  }

  /**
   * Save the language used for subsequent step titles.
   * @param language - selected language for new step titles.
   * @returns settlement after the Host accepts the language.
   */
  async setTitleLanguage(language: string): Promise<void> {
    if (!await this.form.set('titleLanguage', language)) throw new Error('Step title language was not saved')
  }

  /**
   * Notify a listener only when the read value moves.
   * @param read - reads the observable's current value.
   * @param listener - renderer-bound subscriber.
   * @returns unsubscribe.
   */
  private watch(read: () => string | boolean, listener: () => void): () => void {
    let previous = read()
    return this.form.subscribe(() => {
      const next = read()
      if (next === previous) return
      previous = next
      listener()
    })
  }
}
