// @vitest-environment jsdom
/** Persisted disclosure of the View tab row: default, readback, and refused storage. */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { VIEW_TABS_STORAGE_KEY, readViewTabsExpanded, writeViewTabsExpanded } from '../src/client/view-tabs-disclosure.ts'

afterEach(() => {
  vi.restoreAllMocks()
})

describe('View tab row disclosure', () => {
  it('collapses until a stored expansion exists', () => {
    localStorage.clear()
    expect(readViewTabsExpanded()).toBe(false)
    localStorage.setItem(VIEW_TABS_STORAGE_KEY, 'true')
    expect(readViewTabsExpanded()).toBe(true)
    localStorage.setItem(VIEW_TABS_STORAGE_KEY, 'unexpected')
    expect(readViewTabsExpanded()).toBe(false)
  })

  it('stores both disclosure choices under one key', () => {
    writeViewTabsExpanded(true)
    expect(localStorage.getItem(VIEW_TABS_STORAGE_KEY)).toBe('true')
    writeViewTabsExpanded(false)
    expect(localStorage.getItem(VIEW_TABS_STORAGE_KEY)).toBe('false')
  })

  it('keeps the collapsed default and survives a refusing store', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('storage denied') })
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('storage denied') })
    expect(readViewTabsExpanded()).toBe(false)
    expect(() => { writeViewTabsExpanded(true) }).not.toThrow()
  })
})
