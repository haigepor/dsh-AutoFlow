import { describe, expect, it, vi } from 'vitest'
import type { StoredEntry } from '@deepseek-ai/dsh-client-ui-slots/client'
import { orderSections, projectSections } from '../src/client/sections.ts'

function entry(id: string, order: number | undefined, label: StoredEntry['options']['label'], registrant?: string): StoredEntry {
  return {
    component: () => null,
    options: { id, ...order === undefined ? {} : { order }, ...label === undefined ? {} : { label } },
    ...registrant === undefined ? {} : { registrant },
  }
}

describe('projectSections', () => {
  it('orders sections by ascending order, keeping registration order for ties, and resolves locale thunks', () => {
    const report = vi.fn()
    const sections = projectSections([
      entry('later', 100, 'Change requests'),
      entry('first', 0, () => 'Environment'),
      entry('tie', 100, 'Outputs'),
      entry('default', undefined, 'Default order'),
    ], report)
    expect(sections).toEqual([
      { id: 'first', label: 'Environment' },
      { id: 'default', label: 'Default order' },
      { id: 'later', label: 'Change requests' },
      { id: 'tie', label: 'Outputs' },
    ])
    expect(report).not.toHaveBeenCalled()
  })

  it('reports and leaves out a section that cannot be titled', () => {
    const report = vi.fn()
    const sections = projectSections([
      entry('untitled', 0, undefined, 'acme-plugin'),
      entry('blank', 1, ''),
      entry('titled', 2, 'Titled'),
    ], report)
    expect(sections).toEqual([{ id: 'titled', label: 'Titled' }])
    expect(report).toHaveBeenCalledTimes(2)
    expect(report.mock.calls[0]?.[0]).toContain('"untitled" from acme-plugin')
    expect(report.mock.calls[1]?.[0]).toContain('"blank" from an unknown registrant')
  })
})

describe('orderSections', () => {
  const section = (id: string) => ({ id, label: id.toUpperCase() })
  const registered = [section('changes'), section('subagents'), section('jobs'), section('environment')]
  const ids = (preferred: readonly string[], sections = registered): string[] => orderSections(sections, preferred).map(entry => entry.id)

  it('keeps the registered order, and the same array, while the reader chose none of the live sections', () => {
    expect(orderSections(registered, [])).toBe(registered)
    expect(orderSections(registered, ['gone', 'also-gone'])).toBe(registered)
  })

  it('puts the sections the choice names in its order, ignoring unknown and repeated ids', () => {
    expect(ids(['environment', 'jobs', 'subagents', 'changes'])).toEqual(['jobs', 'subagents', 'changes', 'environment'])
    expect(ids(['jobs', 'gone', 'jobs', 'subagents', 'changes'])).toEqual(['jobs', 'subagents', 'changes', 'environment'])
  })

  it('places a section the choice does not name after the one it follows in the registered order', () => {
    // `changes` has no section before it once Environment is set aside, so it leads; `jobs` follows `subagents`.
    expect(ids(['subagents', 'environment'])).toEqual(['changes', 'subagents', 'jobs', 'environment'])
    expect(ids(['jobs', 'changes'])).toEqual(['jobs', 'changes', 'subagents', 'environment'])
  })

  it('keeps Environment last whatever place the choice or the registered order gives it', () => {
    expect(ids(['jobs', 'subagents', 'environment', 'changes'])).toEqual(['jobs', 'subagents', 'changes', 'environment'])
    // A section registered after Environment still shows before it, with or without a choice.
    const early = [registered[3]!, section('early'), ...registered.slice(0, 3)]
    expect(ids([], early)).toEqual(['early', 'changes', 'subagents', 'jobs', 'environment'])
    expect(ids(['jobs', 'early'], early)).toEqual(['jobs', 'early', 'changes', 'subagents', 'environment'])
    // Without an Environment section nothing is held last.
    const without = registered.slice(0, -1)
    expect(orderSections(without, [])).toBe(without)
    expect(ids(['jobs'], without)).toEqual(['changes', 'subagents', 'jobs'])
  })
})
