// @vitest-environment jsdom
/** Settings navigation retains drafts while suspending inactive subscriptions and effects. */
import { useEffect, useState } from 'react'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { bindSnapshotSelector, makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import { SettingsPage } from '../src/client/SettingsPage.tsx'
import { createSettingsShellStore } from '../src/client/shell-store.ts'
import type { SettingsPageComponentProps, SettingsSectionRow } from '../src/client/shell-contract.ts'
import { en } from '../src/client/locales.ts'

let scrollIntoView: PropertyDescriptor | undefined
beforeEach(() => {
  vi.stubGlobal('matchMedia', vi.fn(() => ({ matches: false })))
  scrollIntoView = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'scrollIntoView')
  Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', { configurable: true, value: vi.fn() })
})
afterEach(() => {
  cleanup()
  if (scrollIntoView === undefined) Reflect.deleteProperty(HTMLElement.prototype, 'scrollIntoView')
  else Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', scrollIntoView)
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

function mount() {
  const shell = createSettingsShellStore().create()
  const source = createSnapshotStore({ revision: 1 })
  const mounts: Record<string, number> = {}
  const activeEffects = new Set<string>()
  let subscriptions = 0
  const useData = bindSnapshotSelector({
    getSnapshot: () => source.getSnapshot(),
    subscribe: (listener: () => void) => {
      subscriptions++
      const dispose = source.subscribe(listener)
      return () => { subscriptions--; dispose() }
    },
  })
  function Section({ id }: { id: string }) {
    const [draft, setDraft] = useState(() => {
      mounts[id] = (mounts[id] ?? 0) + 1
      return ''
    })
    const revision = useData(state => state.revision)
    useEffect(() => {
      activeEffects.add(id)
      return () => { activeEffects.delete(id) }
    }, [id])
    return (
      <div>
        <label>{id} draft<input value={draft} onChange={(event) => { setDraft(event.target.value) }} /></label>
        <p>{id} revision {revision}</p>
      </div>
    )
  }
  let rows: readonly SettingsSectionRow[] = [
    { id: 'general', order: 0, label: 'General' },
    { id: 'models', order: 1, label: 'Models' },
    { id: 'skills', order: 2, label: 'Skills' },
  ]
  const props = {
    useStore: bindSnapshotSelector(shell), actions: shell.actions,
    useSections: (select: (value: readonly SettingsSectionRow[]) => readonly SettingsSectionRow[]) => select(rows),
    useSearchEntries: () => [], closeSettings: () => { shell.actions.close() }, preloadSection: vi.fn(),
    renderSlot: (name: string) => name === 'settings.header' ? 'Settings' : null,
    renderFactorySlot: (name: string, owner: { id: string }) => name === 'settings.section.view' ? <Section id={owner.id} /> : null,
    t: makeTranslate(en),
  } as SettingsPageComponentProps
  act(() => { shell.actions.open() })
  const view = render(<SettingsPage {...props} />)
  return { shell, mounts, activeEffects, source, subscriptions: () => subscriptions,
    setRows: (next: readonly SettingsSectionRow[]) => { rows = next; view.rerender(<SettingsPage {...props} />) },
  }
}

describe('settings section retention', () => {
  it('initializes each visited page once and preserves its draft across navigation', () => {
    const fixture = mount()
    fireEvent.change(screen.getByRole('textbox', { name: 'general draft' }), { target: { value: 'unsaved' } })
    fireEvent.click(screen.getByRole('button', { name: 'Models' }))
    expect(fixture.mounts).toEqual({ general: 1, models: 1 })
    expect(screen.queryByRole('textbox', { name: 'general draft' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'General' }))
    expect(fixture.mounts).toEqual({ general: 1, models: 1 })
    expect(screen.getByRole('textbox', { name: 'general draft' }).getAttribute('value')).toBe('unsaved')
    expect(screen.queryByRole('textbox', { name: 'skills draft' })).toBeNull()
  })

  it('disconnects inactive effects, reads fresh data on return, and releases all pages on close', () => {
    const fixture = mount()
    fireEvent.click(screen.getByRole('button', { name: 'Models' }))
    expect([...fixture.activeEffects]).toEqual(['models'])
    expect(fixture.subscriptions()).toBe(1)
    act(() => { fixture.source.update((state) => { state.revision = 2 }) })
    fireEvent.click(screen.getByRole('button', { name: 'General' }))
    expect(screen.getByText('general revision 2')).toBeTruthy()
    expect([...fixture.activeEffects]).toEqual(['general'])
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(fixture.activeEffects.size).toBe(0)
    expect(fixture.subscriptions()).toBe(0)
    act(() => { fixture.shell.actions.open() })
    expect(fixture.mounts.general).toBe(2)
    expect(screen.getByRole('textbox', { name: 'general draft' }).getAttribute('value')).toBe('')
  })

  it('evicts an unregistered page before the same id registers again', () => {
    const fixture = mount()
    fireEvent.click(screen.getByRole('button', { name: 'Models' }))
    fireEvent.change(screen.getByRole('textbox', { name: 'models draft' }), { target: { value: 'old plugin draft' } })
    fixture.setRows([{ id: 'general', order: 0, label: 'General' }])
    expect(screen.getByRole('textbox', { name: 'general draft' })).toBeTruthy()
    expect(document.querySelector('[data-settings-section="models"]')).toBeNull()
    fixture.setRows([{ id: 'general', order: 0, label: 'General' }, { id: 'models', order: 1, label: 'Models' }])
    fireEvent.click(screen.getByRole('button', { name: 'Models' }))
    expect(fixture.mounts.models).toBe(2)
    expect(screen.getByRole('textbox', { name: 'models draft' }).getAttribute('value')).toBe('')
  })
})
