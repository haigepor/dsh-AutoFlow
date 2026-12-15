/**
 * Compact filter popover for the Plugins page control bar.
 *
 * Allows combining group checkboxes with a status radio filter, displaying live
 * counts and an active badge on the trigger button.
 */

import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from 'react'
import {
  Button, IconSlidersTwoOutlineRegular, Tooltip, useDismissOnOutsidePointer,
} from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { PluginManagerLocaleKey } from './locales.ts'
import type { Translate } from './presentation.ts'
import css from './PluginManagerPage.module.css'

/** Group identifiers that can be toggled in the plugin list filter. */
export type PluginGroupFilter = 'bundles' | 'extensions' | 'basic'

/** Status filter mode for the plugin list. */
export type PluginStatusFilter = 'all' | 'running' | 'disabled' | 'attention'

/** Active list filter state for the main Plugins page. */
export interface PluginListFilter {
  readonly groups: readonly PluginGroupFilter[]
  readonly status: PluginStatusFilter
}

/** Initial unfiltered state. */
export const EMPTY_PLUGIN_FILTER: PluginListFilter = {
  groups: [],
  status: 'all',
}

/** Count how many non-default filter dimensions are active. */
export function countActivePluginFilters(filter: PluginListFilter): number {
  return filter.groups.length + (filter.status === 'all' ? 0 : 1)
}

const GROUP_LABELS: Record<PluginGroupFilter, PluginManagerLocaleKey> = {
  bundles: 'bundlesTitle',
  extensions: 'extensionsTitle',
  basic: 'basicTitle',
}

const STATUS_OPTIONS: readonly { readonly value: PluginStatusFilter; readonly labelKey: PluginManagerLocaleKey }[] = [
  { value: 'all', labelKey: 'filterStatusAll' },
  { value: 'running', labelKey: 'filterStatusRunning' },
  { value: 'disabled', labelKey: 'filterStatusDisabled' },
  { value: 'attention', labelKey: 'filterStatusAttention' },
]

/** Props for {@link PluginFilterPopover}. */
export interface PluginFilterPopoverProps {
  /** Current active filter selection. */
  readonly filter: PluginListFilter
  /** Group choices visible under the current top-level scope. */
  readonly availableGroups: readonly PluginGroupFilter[]
  /** Live counts for each group after search and status filtering. */
  readonly groupCounts: Readonly<Record<PluginGroupFilter, number>>
  /** Disable the trigger while the plugin inventory has not loaded. */
  readonly disabled: boolean
  /** Localized dictionary accessor. */
  readonly t: Translate
  /** Update the active filter selection. */
  readonly onChange: (next: PluginListFilter) => void
}

/**
 * Render the filter icon trigger and floating filter popover.
 * @param props - Filter state, available groups, counts, and change handler.
 * @returns The filter trigger wrapper and conditional popover panel.
 */
export function PluginFilterPopover({
  filter, availableGroups, groupCounts, disabled, t, onChange,
}: PluginFilterPopoverProps): ReactNode {
  const [open, setOpen] = useState(false)
  const toggle = useCallback(() => { setOpen(value => !value) }, [])
  const panelId = useId()
  const triggerRef = useRef<HTMLButtonElement | null>(null)
  const panelRef = useRef<HTMLDivElement | null>(null)
  const activeCount = countActivePluginFilters(filter)

  const close = useCallback((): void => { setOpen(false) }, [])
  useDismissOnOutsidePointer(triggerRef, open, close, panelRef)

  useEffect(() => {
    if (!open) return
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape') return
      event.stopPropagation()
      close()
      triggerRef.current?.focus()
    }
    document.addEventListener('keydown', onKeyDown)
    return () => { document.removeEventListener('keydown', onKeyDown) }
  }, [open, close])

  const toggleGroup = (group: PluginGroupFilter): void => {
    const groups = filter.groups.includes(group)
      ? filter.groups.filter(current => current !== group)
      : [...filter.groups, group]
    onChange({ ...filter, groups })
  }

  return (
    <div className={css.filterAnchor} data-plugin-filter>
      <Tooltip label={t('filterTrigger')} side="bottom" delayMs={400} portal disabled={disabled || open}>
        <Button
          ref={triggerRef}
          variant="outline"
          size="sm"
          className={css.filterButton}
          data-active={activeCount > 0 ? 'true' : undefined}
          disabled={disabled}
          aria-label={t('filterTrigger')}
          aria-expanded={open}
          aria-controls={open ? panelId : undefined}
          aria-haspopup="dialog"
          icon={<IconSlidersTwoOutlineRegular size={14} />}
          onClick={toggle}
        >
          {activeCount > 0 ? <span className={css.filterCount}>{activeCount}</span> : null}
        </Button>
      </Tooltip>
      {open ? (
        <div
          ref={panelRef}
          id={panelId}
          className={css.filterPopover}
          role="dialog"
          aria-label={t('filterTrigger')}
        >
          {availableGroups.length > 1 ? (
            <>
              <div className={css.filterSectionLabel}>{t('filterGroups')}</div>
              <div className={css.filterCheckList}>
                {availableGroups.map((group) => {
                  const checked = filter.groups.includes(group)
                  const count = groupCounts[group]
                  return (
                    <button
                      key={group}
                      type="button"
                      role="checkbox"
                      aria-checked={checked}
                      disabled={count === 0 && !checked}
                      className={css.filterCheckOption}
                      data-checked={checked ? 'true' : undefined}
                      onClick={() => { toggleGroup(group) }}
                    >
                      <span className={css.filterCheckBox} aria-hidden="true">{checked ? '✓' : ''}</span>
                      <span className={css.filterOptionLabel}>{t(GROUP_LABELS[group])}</span>
                      <span className={css.filterOptionCount}>{count}</span>
                    </button>
                  )
                })}
              </div>
              <div className={css.filterDivider} aria-hidden="true" />
            </>
          ) : null}
          <div className={css.filterSectionLabel}>{t('filterStatus')}</div>
          <div className={css.filterStatusGrid} role="radiogroup" aria-label={t('filterStatus')}>
            {STATUS_OPTIONS.map(({ value, labelKey }) => {
              const checked = filter.status === value
              return (
                <button
                  key={value}
                  type="button"
                  role="radio"
                  aria-checked={checked}
                  className={css.filterStatusOption}
                  data-checked={checked ? 'true' : undefined}
                  onClick={() => { onChange({ ...filter, status: value }) }}
                >
                  {t(labelKey)}
                </button>
              )
            })}
          </div>
          <div className={css.filterDivider} aria-hidden="true" />
          <button
            type="button"
            className={css.filterResetButton}
            disabled={activeCount === 0}
            onClick={() => { onChange(EMPTY_PLUGIN_FILTER) }}
          >
            {t('filterReset')}
          </button>
        </div>
      ) : null}
    </div>
  )
}
