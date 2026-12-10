/** Accepted value and write queue of the turn-commentary switch. */

import { describe, expect, it, vi } from 'vitest'
import { CommentaryPreference } from '../src/client/commentary-preference.ts'

/** Minimal Host-form stand-in: one boolean field, ordered writes, manual notify. */
class Form {
  value: { enabled?: boolean } | undefined
  accept = true
  readonly written: Array<[string, unknown]> = []
  private readonly listeners = new Set<() => void>()

  constructor(value?: { enabled?: boolean }) {
    this.value = value
  }

  getSnapshot(): { readonly value?: { readonly enabled?: boolean } } {
    return this.value === undefined ? {} : { value: this.value }
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  async set(field: string, value: unknown): Promise<boolean> {
    this.written.push([field, value])
    return this.accept
  }

  /** Publish a Host-side value the way an accepted write would. */
  publish(value: { enabled?: boolean }): void {
    this.value = value
    for (const listener of [...this.listeners]) listener()
  }

  /** Notify listeners without changing the value. */
  notify(): void {
    for (const listener of [...this.listeners]) listener()
  }
}

describe('commentary preference', () => {
  it('keeps the guidance on until the Host publishes a value', () => {
    const preference = new CommentaryPreference(new Form())
    expect(preference.enabled.getSnapshot()).toBe(true)
  })

  it('notifies only when the accepted value changes', () => {
    const form = new Form({ enabled: true })
    const preference = new CommentaryPreference(form)
    const listener = vi.fn()
    const unsubscribe = preference.enabled.subscribe(listener)

    form.notify()
    expect(listener).not.toHaveBeenCalled()

    form.publish({ enabled: false })
    expect(listener).toHaveBeenCalledTimes(1)
    expect(preference.enabled.getSnapshot()).toBe(false)

    unsubscribe()
    form.publish({ enabled: true })
    expect(listener).toHaveBeenCalledTimes(1)
  })

  it('writes the accepted state through the ordered queue', async () => {
    const form = new Form({ enabled: true })
    const preference = new CommentaryPreference(form)

    await preference.setEnabled(false)
    expect(form.written).toEqual([['enabled', false]])
  })

  it('rejects when the Host refuses the write', async () => {
    const form = new Form({ enabled: true })
    form.accept = false

    await expect(new CommentaryPreference(form).setEnabled(false)).rejects.toThrow('Commentary guidance was not saved')
  })
})
