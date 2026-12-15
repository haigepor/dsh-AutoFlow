/** Modal Settings shell: grouped navigation rail and sticky-header section pane. */
import { Activity, useCallback, useEffect, useId, useRef, useState } from 'react'
import clsx from 'clsx'
import {
  GlideHighlight,
  IconCloseOutlineRegular,
  IconRightUpOutlineRegular,
  IconSearchOutlineRegular,
  Modal,
} from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { SettingsPageComponentProps, SettingsSearchRow, SettingsSectionRow } from './shell-contract.ts'
import { SettingsNavIcon } from './SettingsNavIcon.tsx'
import css from './SettingsPage.module.css'

function sectionGroup(id: string): 'preferences' | 'agent' | 'apps' {
  if (['general', 'appearance-theme', 'account'].includes(id)) return 'preferences'
  if (['models', 'agent-presets', 'mcp', 'skills'].includes(id)) return 'agent'
  return 'apps'
}

/** Sections that dismiss Settings and navigate to a dedicated full-window surface. */
function isExternalSection(id: string): boolean {
  return id === 'plugin-manager'
}

type SettingsSectionsProps = Pick<SettingsPageComponentProps, 'renderFactorySlot' | 'closeSettings'> & {
  rows: readonly SettingsSectionRow[]
  active: SettingsSectionRow | undefined
}

/** Visited pages retain local state only for this dialog; inactive effects are disconnected. */
function SettingsSections({ rows, active, renderFactorySlot, closeSettings }: SettingsSectionsProps) {
  const [visited, setVisited] = useState<readonly string[]>(() => active === undefined ? [] : [active.id])
  const retained = visited.filter(id => rows.some(row => row.id === id))
  if (active !== undefined && !retained.includes(active.id)) retained.push(active.id)
  if (retained.length !== visited.length || retained.some((id, index) => id !== visited[index])) setVisited(retained)
  return retained.map(id => (
    <Activity key={id} mode={id === active?.id ? 'visible' : 'hidden'}>
      <div className={css.options} data-settings-section={id} hidden={id !== active?.id} inert={id !== active?.id}>
        <div className={css.optionBody} data-settings-body>
          {renderFactorySlot('settings.section.view', { id, close: () => { closeSettings(false) } })}
        </div>
      </div>
    </Activity>
  ))
}

/**
 * Render the settings modal over the active workspace, preserving conversation state underneath.
 * @param props - Shared settings store, live section ledger, and modal seats.
 * @returns The settings modal dialog when open, or null while closed.
 */
export function SettingsPage({
  renderSlot, renderFactorySlot, useSections, useSearchEntries, useStore, actions, closeSettings, preloadSection, t,
}: SettingsPageComponentProps) {
  const open = useStore(state => state.open)
  const activeId = useStore(state => state.activeId)
  const rows = useSections(snapshot => snapshot)
  const entries = useSearchEntries(snapshot => snapshot)
  // A section can unload while open; the first available section takes its place.
  const active = rows.find(row => row.id === activeId) ?? rows.find(row => row.id === 'general') ?? rows[0]
  const titleId = useId()
  const navId = useId()
  const [query, setQuery] = useState('')
  const searchRef = useRef<HTMLInputElement>(null)
  const bodyRef = useRef<HTMLDivElement>(null)
  const [target, setTarget] = useState<SettingsSearchRow | null>(null)
  const terms = query.trim().toLocaleLowerCase().split(/\s+/).filter(Boolean)
  const sectionLabels = new Map(rows.map(row => [row.id, row.label]))
  const results = terms.length === 0 ? [] : [
    ...entries.filter(entry => sectionLabels.has(entry.sectionId)),
    ...rows.filter(row => !entries.some(entry => entry.sectionId === row.id && entry.label === row.label))
      .map(row => ({ id: `page.${row.id}`, sectionId: row.id, label: row.label })),
  ].map((entry) => {
    const section = sectionLabels.get(entry.sectionId)
    const subtitle = section === entry.label ? undefined : section
    const name = subtitle === undefined ? entry.label : `${entry.label} ${subtitle}`
    return { entry, name, subtitle }
  }).filter(({ name }) => terms.every(term => name.toLocaleLowerCase().includes(term)))
  const [pointerInside, setPointerInside] = useState(false)
  const quietTimer = useRef<number | undefined>(undefined)

  useEffect(() => () => { window.clearTimeout(quietTimer.current) }, [])

  useEffect(() => {
    if (!open) return
    const prepare = (): void => {
      for (const row of rows) if (!isExternalSection(row.id)) preloadSection(row.id)
    }
    if (typeof window.requestIdleCallback === 'function') {
      const idle = window.requestIdleCallback(prepare)
      return () => { window.cancelIdleCallback(idle) }
    }
    const timer = window.setTimeout(prepare, 0)
    return () => { window.clearTimeout(timer) }
  }, [open, rows, preloadSection])

  useEffect(() => {
    if (open) return
    setQuery('')
    setTarget(null)
  }, [open])

  useEffect(() => {
    if (!open || target === null || target.sectionId !== active?.id) return
    const body = bodyRef.current
    if (body === null) return
    let highlighted: HTMLElement | null = null
    let previousTabIndex: string | null = null
    let found = false
    const locate = (): void => {
      if (found) return
      const section = [...body.querySelectorAll<HTMLElement>('[data-settings-section]')]
        .find(node => node.dataset.settingsSection === target.sectionId)
      if (section === undefined) return
      const element = target.target === undefined
        ? [...section.querySelectorAll<HTMLElement>('h1,h2,h3,label,button,div,span')]
          .filter(node => node.textContent.trim() === target.label).at(-1)
        : section.querySelector<HTMLElement>(target.target)
      if (element === undefined || element === null) return
      found = true
      highlighted = element
      previousTabIndex = element.getAttribute('tabindex')
      element.setAttribute('tabindex', '-1')
      element.setAttribute('data-settings-found', 'true')
      element.scrollIntoView({ block: 'center', behavior: 'auto' })
      element.focus({ preventScroll: true })
    }
    const frame = window.requestAnimationFrame(locate)
    const observer = new MutationObserver(locate)
    observer.observe(body, { subtree: true, childList: true })
    const timer = window.setTimeout(() => { setTarget(null) }, 2200)
    return () => {
      window.cancelAnimationFrame(frame)
      observer.disconnect()
      window.clearTimeout(timer)
      if (highlighted !== null) {
        highlighted.removeAttribute('data-settings-found')
        if (previousTabIndex === null) highlighted.removeAttribute('tabindex')
        else highlighted.setAttribute('tabindex', previousTabIndex)
      }
    }
  }, [open, target, active?.id])

  const close = useCallback(() => { closeSettings(true) }, [closeSettings])
  const selectResult = (entry: SettingsSearchRow): void => {
    setTarget(entry)
    setQuery('')
    actions.select(entry.sectionId)
  }

  return (
    <Modal
      open={open}
      onClose={close}
      title={t('title')}
      headless
      surface="opaque"
      shortcutModal="settings"
      {...(css.modal === undefined ? {} : { className: css.modal })}
    >
      <div className={css.page} data-settings-page>
        <div className={css.navViewport}>
          <nav
            className={clsx(css.nav, !pointerInside && css.quietBars)}
            aria-labelledby={titleId}
            onPointerEnter={() => { window.clearTimeout(quietTimer.current); setPointerInside(true) }}
            onPointerLeave={() => { quietTimer.current = window.setTimeout(() => { setPointerInside(false) }, 2000) }}
          >
            <div className={css.navTop} data-window-drag>
              <span id={titleId} className={css.navTitle}>{renderSlot('settings.header', {})}</span>
              <button
                type="button"
                className={css.mobileClose}
                aria-label={t('close')}
                onClick={() => { closeSettings(true) }}
              >
                <IconCloseOutlineRegular size={14} />
              </button>
            </div>
            <div className={css.searchBox}>
              <IconSearchOutlineRegular size={14} />
              <input
                ref={searchRef}
                type="search"
                aria-label={t('search.label')}
                placeholder={t('search.placeholder')}
                value={query}
                onChange={(event) => { setQuery(event.target.value) }}
                onKeyDown={(event) => {
                  if (event.key === 'Escape' && query !== '') {
                    event.preventDefault()
                    event.stopPropagation()
                    setQuery('')
                  }
                  if (event.key === 'Enter' && terms.length > 0 && results[0] !== undefined) {
                    event.preventDefault()
                    selectResult(results[0].entry)
                  }
                }}
              />
              {query !== '' && (
                <button
                  type="button"
                  aria-label={t('search.clear')}
                  onClick={() => { setQuery(''); searchRef.current?.focus() }}
                >
                  <IconCloseOutlineRegular size={12} />
                </button>
              )}
            </div>
            <div id={navId} className={css.navList}>
              {terms.length === 0 && (
                <GlideHighlight className={css.glideHighlight} rowSelector="[data-settings-nav-row]" clearOnSelector="h2" />
              )}
              {terms.length > 0 ? (
                <div className={css.searchResults} aria-label={t('search.results')}>
                  <p className={css.searchStatus} role="status">
                    {results.length === 0 ? t('search.empty') : t('search.count', { count: results.length })}
                  </p>
                  {results.map(({ entry, name, subtitle }) => (
                    <button
                      key={entry.id}
                      type="button"
                      className={css.result}
                      aria-label={name}
                      onClick={() => { selectResult(entry) }}
                    >
                      <span>{entry.label}</span>
                      {subtitle !== undefined && <small>{subtitle}</small>}
                    </button>
                  ))}
                </div>
              ) : (['preferences', 'agent', 'apps'] as const).map((group) => {
                const groupRows = rows.filter(row => sectionGroup(row.id) === group)
                if (groupRows.length === 0) return null
                return (
                  <div key={group} className={css.navGroup}>
                    <h2 className={css.groupTitle}>
                      {t(`group.${group}`)}
                      <span aria-hidden="true">{groupRows.length}</span>
                    </h2>
                    {groupRows.map(row => (
                      <button
                        key={row.id}
                        data-modal-autofocus={row.id === active?.id ? '' : undefined}
                        onFocus={(event) => { preloadSection(row.id); event.currentTarget.scrollIntoView({ block: 'nearest', inline: 'nearest' }) }}
                        onPointerEnter={() => { preloadSection(row.id) }}
                        data-settings-nav-row
                        type="button"
                        className={clsx(css.navCell, row.id === active?.id && css.active)}
                        aria-label={row.label}
                        aria-current={row.id === active?.id ? 'page' : undefined}
                        onClick={() => { actions.select(row.id) }}
                      >
                        <span className={css.navGlyph} aria-hidden="true">
                          {renderSlot('settings.section.icon', { size: 16, active: active?.id === row.id }, {
                            only: row.id, fallback: <SettingsNavIcon id={row.id} />,
                          })}
                        </span>
                        <span className={css.navLabel}>{row.label}</span>
                        {isExternalSection(row.id) && (
                          <span className={css.externalIcon} aria-hidden="true">
                            <IconRightUpOutlineRegular size={12} />
                          </span>
                        )}
                      </button>
                    ))}
                  </div>
                )
              })}
            </div>
            <footer className={css.navFooter}>
              <div className={css.navActions}>{renderSlot('settings.action', {})}</div>
            </footer>
          </nav>
        </div>
        <section ref={bodyRef} className={css.content} aria-label={active?.label ?? t('title')}>
          <button
            type="button"
            className={css.closeButton}
            aria-label={t('close')}
            onClick={() => { closeSettings(true) }}
          >
            <IconCloseOutlineRegular size={14} />
          </button>
          <SettingsSections rows={rows} active={active} renderFactorySlot={renderFactorySlot} closeSettings={closeSettings} />
        </section>
      </div>
    </Modal>
  )
}
