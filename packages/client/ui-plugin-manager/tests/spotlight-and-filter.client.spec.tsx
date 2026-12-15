// @vitest-environment jsdom
/** Spotlight carousel, search, scope switch, and filter popover behavior on the Plugins page. */
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { PluginSpotlightBanner } from '../src/client/PluginSpotlightBanner.tsx'
import {
  countActivePluginFilters, EMPTY_PLUGIN_FILTER, PluginFilterPopover, type PluginListFilter,
} from '../src/client/PluginFilterPopover.tsx'
import { en } from '../src/client/locales.ts'
import type { PackageView } from '../src/client/manager-store.ts'
import type { Translate } from '../src/client/presentation.ts'

afterEach(() => { cleanup() })

const t: Translate = (key, params) => {
  let value: string = Reflect.get(en, key) ?? String(key)
  if (params !== undefined) {
    for (const [name, replacement] of Object.entries(params)) {
      value = value.replaceAll(`{${name}}`, String(replacement))
    }
  }
  return value
}

const resolveText = (value: string | Readonly<Record<string, string>>): string =>
  typeof value === 'string' ? value : value.en ?? Object.values(value)[0] ?? ''

function makePkg(overrides: Partial<PackageView> = {}): PackageView {
  return {
    name: 'dsh-plugin-alpha',
    version: '1.0.0',
    installed: true,
    availability: 'profile',
    official: false,
    optional: false,
    enabled: true,
    removable: true,
    rows: [],
    meta: {
      title: 'Alpha plugin',
      description: 'Alpha description.',
    },
    ...overrides,
  }
}

describe('PluginSpotlightBanner', () => {
  it('renders nothing when given no packages', () => {
    const { container } = render(
      <PluginSpotlightBanner packages={[]} t={t} resolveText={resolveText} hasUpdate={() => false} onOpen={vi.fn()} />,
    )
    expect(container.firstChild).toBeNull()
  })

  it('cycles slides via edge navigation arrows and bottom indicators and opens details', () => {
    const onOpen = vi.fn()
    const onUpdate = vi.fn()
    const first = makePkg({
      name: 'dsh-plugin-afp',
      meta: { title: 'AFP Curator', description: 'Image search and curation.' },
      update: {
        name: 'dsh-plugin-afp',
        repository: 'https://github.com/example/dsh-plugin-afp',
        automatic: false,
        restartRequired: false,
        status: 'available',
        version: '0.1.14',
      },
      features: [{
        id: 'f1',
        rowId: 'afp',
        title: 'Curation',
        description: 'Image curation workflow.',
        enabled: true,
        defaultEnabled: true,
      }],
    })
    const second = makePkg({
      name: 'dsh-plugin-visual',
      meta: { title: 'Visual Curator', description: 'Reference style boards.' },
    })
    render(
      <PluginSpotlightBanner
        packages={[first, second]}
        t={t}
        resolveText={resolveText}
        hasUpdate={pkg => pkg.update?.status === 'available'}
        onOpen={onOpen}
        onUpdate={onUpdate}
      />,
    )

    expect(screen.getByText('AFP Curator')).toBeTruthy()
    expect(screen.getByText('Curation')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: en.updatesInstall }))
    expect(onUpdate).toHaveBeenCalledWith(first)

    fireEvent.click(screen.getByRole('button', { name: en.spotlightNext }))
    expect(screen.getByText('Visual Curator')).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: en.spotlightGoTo.replace('{n}', '1') }))
    expect(screen.getByText('AFP Curator')).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: en.spotlightPrev }))
    expect(screen.getByText('Visual Curator')).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: en.spotlightViewDetails }))
    expect(onOpen).toHaveBeenCalledWith(second)
  })
})

describe('PluginFilterPopover', () => {
  it('toggles group and status filters, shows active count, resets, and closes on Escape', () => {
    let current: PluginListFilter = EMPTY_PLUGIN_FILTER
    const onChange = vi.fn((next: PluginListFilter) => { current = next })
    const { rerender } = render(
      <PluginFilterPopover
        filter={current}
        availableGroups={['basic', 'extensions', 'bundles']}
        groupCounts={{ basic: 4, extensions: 3, bundles: 5 }}
        disabled={false}
        t={t}
        onChange={onChange}
      />,
    )

    expect(countActivePluginFilters(current)).toBe(0)
    fireEvent.click(screen.getByRole('button', { name: en.filterTrigger }))
    const dialog = screen.getByRole('dialog', { name: en.filterTrigger })

    fireEvent.click(within(dialog).getByRole('checkbox', { name: /Installed plugins/ }))
    expect(current).toEqual({ groups: ['bundles'], status: 'all' })

    rerender(
      <PluginFilterPopover
        filter={current}
        availableGroups={['basic', 'extensions', 'bundles']}
        groupCounts={{ basic: 4, extensions: 3, bundles: 5 }}
        disabled={false}
        t={t}
        onChange={onChange}
      />,
    )

    fireEvent.click(within(screen.getByRole('dialog')).getByRole('radio', { name: en.filterStatusDisabled }))
    expect(current).toEqual({ groups: ['bundles'], status: 'disabled' })
    expect(countActivePluginFilters(current)).toBe(2)

    rerender(
      <PluginFilterPopover
        filter={current}
        availableGroups={['basic', 'extensions', 'bundles']}
        groupCounts={{ basic: 4, extensions: 3, bundles: 5 }}
        disabled={false}
        t={t}
        onChange={onChange}
      />,
    )

    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: en.filterReset }))
    expect(current).toEqual(EMPTY_PLUGIN_FILTER)

    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.queryByRole('dialog')).toBeNull()
  })
})
