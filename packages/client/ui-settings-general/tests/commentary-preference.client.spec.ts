/** Accepted values and write queue of the turn-commentary settings. */

import { describe, expect, it, vi } from 'vitest'
import { CommentaryPreference } from '../src/client/commentary-preference.ts'

/** Minimal Host-form stand-in: ordered writes, manual notify. */
class Form {
  value: { enabled?: boolean; detail?: string; titleLanguage?: string } | undefined
  accept = true
  readonly written: Array<[string, unknown]> = []
  private readonly listeners = new Set<() => void>()

  constructor(value?: { enabled?: boolean; detail?: string; titleLanguage?: string }) {
    this.value = value
  }

  getSnapshot(): { readonly value: { readonly enabled?: boolean; readonly detail?: string; titleLanguage?: string } | undefined } {
    return { value: this.value }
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
  publish(value: { enabled?: boolean; detail?: string; titleLanguage?: string }): void {
    this.value = value
    for (const listener of [...this.listeners]) listener()
  }

  /** Notify listeners without changing the value. */
  notify(): void {
    for (const listener of [...this.listeners]) listener()
  }
}

describe('commentary preference', () => {
  it('keeps the guidance on and the standard tier until the Host publishes a value', () => {
    const preference = new CommentaryPreference(new Form())
    expect(preference.enabled.getSnapshot()).toBe(true)
    expect(preference.detail.getSnapshot()).toBe('standard')
  })

  it('reads a published tier and falls back for an unknown one', () => {
    const preference = new CommentaryPreference(new Form({ detail: 'detailed' }))
    expect(preference.detail.getSnapshot()).toBe('detailed')

    const unknown = new CommentaryPreference(new Form({ detail: 'verbose' }))
    expect(unknown.detail.getSnapshot()).toBe('standard')
  })

  it('notifies only when the accepted value changes', () => {
    const form = new Form({ enabled: true, detail: 'standard' })
    const preference = new CommentaryPreference(form)
    const switchListener = vi.fn()
    const detailListener = vi.fn()
    const stopSwitch = preference.enabled.subscribe(switchListener)
    const stopDetail = preference.detail.subscribe(detailListener)

    form.notify()
    expect(switchListener).not.toHaveBeenCalled()
    expect(detailListener).not.toHaveBeenCalled()

    form.publish({ enabled: false, detail: 'standard' })
    expect(switchListener).toHaveBeenCalledTimes(1)
    expect(detailListener).not.toHaveBeenCalled()

    form.publish({ enabled: false, detail: 'concise' })
    expect(detailListener).toHaveBeenCalledTimes(1)
    expect(preference.detail.getSnapshot()).toBe('concise')

    stopSwitch()
    stopDetail()
    form.publish({ enabled: true, detail: 'detailed' })
    expect(switchListener).toHaveBeenCalledTimes(1)
    expect(detailListener).toHaveBeenCalledTimes(1)
  })

  it('defaults to English and follows only accepted language changes', () => {
    const form = new Form()
    const preference = new CommentaryPreference(form)
    const listener = vi.fn()
    const stop = preference.titleLanguage.subscribe(listener)
    expect(preference.titleLanguage.getSnapshot()).toBe('en')
    form.publish({ titleLanguage: 'zh' })
    form.publish({ titleLanguage: 'zh', enabled: false })
    expect(listener).toHaveBeenCalledTimes(1)
    expect(preference.titleLanguage.getSnapshot()).toBe('zh')
    stop()
  })

  it('writes all fields through the ordered queue', async () => {
    const form = new Form({ enabled: true, detail: 'standard' })
    const preference = new CommentaryPreference(form)

    await preference.setEnabled(false)
    await preference.setDetail('detailed')
    await preference.setTitleLanguage('ja')
    expect(form.written).toEqual([['enabled', false], ['detail', 'detailed'], ['titleLanguage', 'ja']])
  })

  it('rejects when the Host refuses a write', async () => {
    const form = new Form({ enabled: true, detail: 'standard' })
    form.accept = false
    await expect(new CommentaryPreference(form).setTitleLanguage('zh')).rejects.toThrow('Step title language was not saved')

    await expect(new CommentaryPreference(form).setEnabled(false)).rejects.toThrow('Commentary guidance was not saved')
    await expect(new CommentaryPreference(form).setDetail('concise')).rejects.toThrow('Commentary detail was not saved')
  })
})
