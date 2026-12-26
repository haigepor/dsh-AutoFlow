/** The composer shares the per-session catalog and selection writer with /model. */
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore,
  type CSSProperties, type KeyboardEvent } from 'react'
import type {} from '@deepseek-ai/dsh-agent-team/client'
import clsx from 'clsx'
import type { ModelSelection } from '@deepseek-ai/dsh-api-remotes/client'
import type { ModelReasoningEffort, ModelServiceTier } from '@deepseek-ai/dsh-api-settings-controller/types'
import {
  IconCheckOutlineRegular, IconChevronDownOutlineRegular, IconChevronLeftOutlineRegular, IconCloseFillRegular,
  IconDataOutlineRegular, IconSearchOutlineRegular, IconWarningOutlineRegular, MenuSurface, StateDot, Tag, Toast, Tooltip,
} from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { InjectFace, PropsLocale, PropsRenderSlots, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type {} from '@deepseek-ai/dsh-client-ui-responsive/client'
import { TextSearchIndex } from '@deepseek-ai/dsh-util-text-search'
import type { ModelLabelOwner, ModelMenuControls, ModelMenuPaneRef, ModelSelectInjected } from './slots.ts'
import { pickerGroups } from './provider-order.ts'
import { preservedEffort, selectableEfforts } from './directory.ts'
import css from './ModelSelect.module.css'

type PickerSlots = 'conversation.input.model.teamIcon' | 'conversation.input.model.label' | 'conversation.input.model.options' | 'conversation.input.model.pane'
  | 'conversation.input.model.icon' | 'conversation.input.model.manage' | 'conversation.input.model.permission'

type PickerProps = InjectFace<ModelSelectInjected>
  & Pick<PropsRuntime<'conversation.input.model'>, 'locked' | 'optionsLocked' | 'useProjection' | 'useMobile' | 'useDocumentPortal'> & PropsLocale<'model'>
  & Pick<PropsRenderSlots<PickerSlots>, 'renderSlot'>

function Star({ filled, size = 14 }: { filled: boolean; size?: number }) {
  return <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" stroke="currentColor" strokeWidth="1.8"
    fill={filled ? 'currentColor' : 'none'} strokeLinejoin="round">
    <path d="m12 2 3.1 6.5 7.1 1-5.1 5 .95 7L12 18.2l-6.1 3.3 1-7-5.1-5 7.1-1Z" />
  </svg>
}

const EFFORT_BARS: Record<string, number> = {
  off: 0, minimal: 1, low: 1, medium: 2, high: 3, xhigh: 4, max: 4,
}

function EffortMeter({ id, index, total }: { id: string; index: number; total: number }) {
  const lit = EFFORT_BARS[id] ?? Math.min(4, Math.max(1, Math.round(((index + 1) / total) * 4)))
  return <svg aria-hidden="true" className={css.effortMeter} width="14" height="12" viewBox="0 0 14 12" fill="currentColor">
    <rect x="0" y="8" width="2.4" height="4" rx="1.2" data-lit={lit >= 1 ? '' : undefined} />
    <rect x="3.8" y="5.5" width="2.4" height="6.5" rx="1.2" data-lit={lit >= 2 ? '' : undefined} />
    <rect x="7.6" y="3" width="2.4" height="9" rx="1.2" data-lit={lit >= 3 ? '' : undefined} />
    <rect x="11.4" y="0.5" width="2.4" height="11.5" rx="1.2" data-lit={lit >= 4 ? '' : undefined} />
  </svg>
}

function Bolt() {
  return <svg aria-hidden="true" width="13" height="13" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="1.8"
    fill="none" strokeLinejoin="round"><path d="M14 2 3 14h8l-1 8 11-12h-8Z" /></svg>
}

/**
 * Render the composer model trigger, searchable provider catalog and session options.
 * @param props - session actions, catalog, translations and plugin slots.
 * @returns the picker, or null for a session without model selection.
 */
export function ModelSelect({ locked, optionsLocked, available, directory, load, select, resolveText, t, renderSlot,
  useProjection, useMobile, useDocumentPortal, useModelFavorites, saveFavorites }: PickerProps) {
  const teamEnabled = useProjection('agentTeam', team => team?.enabled === true)
  const state = useSyncExternalStore(
    fn => directory.subscribe(fn),
    () => directory.getSnapshot(),
  )
  const mobile = useMobile()
  const Portal = useDocumentPortal()
  const [open, setOpen] = useState(false)
  const [detail, setDetail] = useState<ModelMenuPaneRef | null>(null)
  const [provider, setProvider] = useState<string | null>(null)
  const [query, setQuery] = useState('')
  const [highlighted, setHighlighted] = useState<string | null>(null)
  const [selectionFocus, setSelectionFocus] = useState(false)
  const stored = useModelFavorites(value => value)
  const favorites = useMemo(() => new Set(Array.isArray(stored)
    ? stored.filter((value): value is string => typeof value === 'string') : []), [stored])
  const lastActionRef = useRef<'load' | 'select'>('load')
  const [toast, setToast] = useState<{ seq: number; text: string } | null>(null)
  const dismissToast = useCallback(() => { setToast(null) }, [])
  const toastSeq = useRef(0)
  const rootRef = useRef<HTMLDivElement | null>(null)
  const triggerRef = useRef<HTMLButtonElement | null>(null)
  const searchRef = useRef<HTMLInputElement | null>(null)
  const menuRef = useRef<HTMLDivElement | null>(null)
  const insidePress = useRef<Event | null>(null)
  const returnPane = useRef<string | null>(null)
  const focusAfterWrite = useRef<'model' | 'effort' | 'speed' | null>(null)
  const id = useId()
  const anchorStyle: CSSProperties & Record<'--dsh-model-anchor', string> = {
    '--dsh-model-anchor': `--dsh-model-${id.replace(/[^\w-]/g, '')}`,
  }

  const accountProviderName = t('provider.account')
  const groups = useMemo(() => pickerGroups(state.groups, accountProviderName).map(group => ({
    ...group,
    provider: {
      id: group.id,
      name: group.name,
    },
  })), [state.groups, accountProviderName])
  const catalog = useMemo(() => groups.flatMap(group => group.models.map(model => ({
    group, model, key: JSON.stringify([group.id, model.id]),
  }))), [groups])
  const index = useMemo(() => new TextSearchIndex(catalog, ({ group, model }) => ({
    fuzzy: [model.name, model.id], substring: [model.description, group.provider.name, group.id],
  })), [catalog])
  const currentChoice = catalog.find(item => item.group.id === state.current?.provider && item.model.id === state.current.model)
  const routes = groups.filter(group => group.models.length > 0)
  const selectedProvider = provider === null ? null : routes.find(group => group.id === provider)?.id ?? routes[0]?.id
  const searching = query.trim() !== ''
  const results = useMemo(() => {
    if (searching) return index.search(query)
    if (selectedProvider === null) return catalog.filter(item => favorites.has(item.key))
    return catalog.filter(item => item.group.id === selectedProvider)
      .sort((left, right) => Number(favorites.has(right.key)) - Number(favorites.has(left.key)))
  }, [catalog, index, query, searching, selectedProvider, favorites])
  const active = results.find(item => item.key === (highlighted ?? (searching ? undefined : currentChoice?.key))) ?? results[0]
  const activeIndex = active === undefined ? -1 : results.indexOf(active)
  const reasoning = currentChoice?.model.reasoning
  const effectiveEffort = state.current?.reasoningEffort ?? reasoning?.defaultEffort
  const levelName = (effort: ModelReasoningEffort): string => {
    // These are display aliases only; selectable identifiers remain Host-owned.
    switch (effort.id) {
      case 'off': return t('effort.off')
      case 'minimal': return t('effort.minimal')
      case 'low': return t('effort.low')
      case 'medium': return t('effort.medium')
      case 'high': return t('effort.high')
      case 'xhigh': return t('effort.xhigh')
      case 'max': return t('effort.max')
      default: return effort.name
    }
  }
  const efforts = selectableEfforts(currentChoice?.group.id, reasoning)
  const currentLevel = reasoning?.efforts.find(level => level.id === effectiveEffort)
  const effortLabel = currentChoice === undefined ? undefined : reasoning === undefined
    ? state.retainedEffort
    : effectiveEffort === undefined
      ? undefined
      : currentLevel === undefined ? effectiveEffort : levelName(currentLevel)
  const serviceTiers = currentChoice?.model.serviceTiers
  const effectiveSpeed = state.current?.serviceTier ?? serviceTiers?.defaultTier ?? serviceTiers?.tiers[0]?.id
  const speedName = (tier: ModelServiceTier): string => {
    switch (tier.id) {
      case 'default': return t('speed.default')
      case 'priority': return t('speed.priority')
      case 'ultrafast': return t('speed.ultrafast')
      default: return tier.name
    }
  }
  const currentSpeed = serviceTiers?.tiers.find(tier => tier.id === effectiveSpeed)
  const triggerSpeedLabel = effectiveSpeed && effectiveSpeed !== 'default'
    ? currentSpeed ? speedName(currentSpeed) : effectiveSpeed
    : undefined
  const { pending } = state
  const busy = pending !== null
  const disabled = busy || locked
  const reload = (): void => {
    lastActionRef.current = 'load'
    load()
  }

  const close = (restoreFocus = false): void => {
    focusAfterWrite.current = null
    setOpen(false)
    if (restoreFocus) {
      setSelectionFocus(true)
      triggerRef.current?.focus()
    }
  }
  const show = (): void => {
    setSelectionFocus(false)
    triggerRef.current?.focus()
    setDetail(null)
    setQuery('')
    setHighlighted(null)
    setProvider(catalog.some(item => favorites.has(item.key)) ? null : currentChoice?.group.id ?? routes[0]?.id ?? '')
    setOpen(true)
    if (!busy) reload()
  }

  useEffect(() => {
    if (!open) return
    const owner = triggerRef.current?.ownerDocument ?? document
    const outside = (event: Event): void => {
      if (insidePress.current === event) return
      close()
    }
    owner.addEventListener('focusin', outside)
    owner.addEventListener('pointerdown', outside)
    owner.addEventListener('mousedown', outside)
    return () => {
      owner.removeEventListener('focusin', outside)
      owner.removeEventListener('pointerdown', outside)
      owner.removeEventListener('mousedown', outside)
    }
  }, [open])

  useLayoutEffect(() => {
    if (!open) return
    const menu = menuRef.current
    if (detail !== null) {
      if (!menu?.contains(menu.ownerDocument.activeElement)) menu?.focus()
      return
    }
    const key = returnPane.current
    returnPane.current = null
    const previous = key === null ? undefined : Array.from(menu?.querySelectorAll<HTMLButtonElement>('[data-model-menu-pane]') ?? [])
      .find(button => button.dataset.modelMenuPane === key)
    const initial = mobile ? menu?.querySelector<HTMLElement>('[data-highlighted] button') ?? menu : searchRef.current
    ;(previous ?? initial)?.focus({ preventScroll: true })
  }, [open, detail, mobile])

  useLayoutEffect(() => {
    if (open && !detail) menuRef.current?.querySelector('[data-highlighted]')?.scrollIntoView?.({ block: 'nearest' })
  }, [open, detail, activeIndex, results])

  useEffect(() => {
    const target = focusAfterWrite.current
    if (busy || !open || !target) return
    focusAfterWrite.current = null
    const option = target === 'model' ? null : menuRef.current?.querySelector<HTMLElement>(
      `[data-options="${target}"] [aria-checked="true"]`)
    ;(option ?? (mobile ? menuRef.current : searchRef.current))?.focus({ preventScroll: true })
  }, [busy, open, state.current, mobile])

  if (!available) return null

  const controls: ModelMenuControls = {
    locked: disabled || optionsLocked === true,
    dismiss: () => { close(true) },
    reportFailure: (message) => { setToast({ seq: ++toastSeq.current, text: message }) },
  }
  const submit = (selection: ModelSelection, target: 'model' | 'effort' | 'speed'): void => {
    if (disabled) return
    lastActionRef.current = 'select'
    focusAfterWrite.current = target
    if (mobile) menuRef.current?.focus({ preventScroll: true })
    else searchRef.current?.focus({ preventScroll: true })
    void select(selection).then((result) => {
      if (result === undefined || result.ok) return
      const { error } = result
      controls.reportFailure(error.code === 'session/writer-held' ? t('error.sessionInUse')
        : t('error.action', { message: `${error.code}: ${error.message}` }))
    })
  }

  const choose = (item: typeof catalog[number]): void => {
    if (item.key === currentChoice?.key) {
      menuRef.current?.querySelector<HTMLElement>('[data-options="effort"] [aria-checked="true"]')?.focus()
      return
    }
    const reasoningEffort = preservedEffort(state.current, item.group.id, item.model)
    submit({
      provider: item.group.id, model: item.model.id,
      ...reasoningEffort === undefined ? {} : { reasoningEffort },
    }, 'model')
  }
  const changeQuery = (value: string): void => {
    setQuery(value)
    setHighlighted(null)
  }
  const switchProvider = (next: string | null): void => {
    setProvider(next)
    changeQuery('')
    if (!mobile) searchRef.current?.focus()
  }
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (!open || event.nativeEvent.isComposing || event.defaultPrevented) return
    const target = event.target as HTMLElement
    if (target !== triggerRef.current && !menuRef.current?.contains(target)) return
    if (event.key === 'Escape' || (detail && event.key === 'Tab')) {
      event.preventDefault()
      event.stopPropagation()
      if (detail && event.key === 'Escape') {
        returnPane.current = detail.key
        setDetail(null)
      } else close(true)
      return
    }
    if (detail) return
    if (event.key === 'Tab') {
      const items = Array.from(menuRef.current?.querySelectorAll<HTMLElement>(
        'input, button, a[href], [tabindex]') ?? []).filter(item => item.tabIndex >= 0 && !item.matches(':disabled'))
      if (target === (event.shiftKey ? items[0] : items.at(-1))) {
        event.preventDefault()
        close(true)
      }
      return
    }
    const search = target === searchRef.current
    const region = target.closest<HTMLElement>('[data-options]')
    const direction = event.key === 'ArrowDown' ? 1 : event.key === 'ArrowUp' ? -1 : 0
    if (direction && (search || region?.dataset.options === 'models' || target === triggerRef.current || target === menuRef.current)) {
      event.preventDefault()
      if (results.length && !disabled) {
        const next = (activeIndex + direction + results.length) % results.length
        const highlighted = results[next]
        if (highlighted !== undefined) setHighlighted(highlighted.key)
        if (!search) menuRef.current?.querySelector<HTMLElement>(`[data-choice="${next}"]`)?.focus()
      }
    } else if (search && (event.key === 'Enter' || (event.key === 'ArrowRight'
      && searchRef.current?.selectionStart === query.length))) {
      event.preventDefault()
      if (active && !disabled) choose(active)
    } else if (search && !query && event.key === 'ArrowLeft') {
      event.preventDefault()
      menuRef.current?.querySelector<HTMLElement>('[data-options="rail"] [aria-pressed="true"]')?.focus()
    } else if (region && (event.key === 'ArrowLeft' || event.key === 'ArrowRight')) {
      event.preventDefault()
      searchRef.current?.focus()
    } else if (direction && region) {
      event.preventDefault()
      const buttons = Array.from(region.querySelectorAll<HTMLButtonElement>('button:not(:disabled)'))
      const at = buttons.findIndex(button => button === target)
      buttons[(at + direction + buttons.length) % buttons.length]?.focus()
    }
  }

  const waiting = currentChoice === undefined && state.status === 'loading'
  const modelLabel = waiting
    ? t('trigger.loading')
    : currentChoice?.model.name
      ?? t('trigger.fallback')
  const showTeam = teamEnabled && !waiting
  const triggerParts = [modelLabel, effortLabel, triggerSpeedLabel, showTeam ? t('trigger.team') : undefined].filter((part): part is string => part !== undefined)
  const triggerLabel = triggerParts.join(' · ')
  const triggerAria = waiting
    ? t('trigger.loading')
    : showTeam
      ? currentChoice === undefined ? triggerLabel : t('trigger.aria', { model: triggerLabel })
      : currentChoice === undefined
        ? t('trigger.selectAria')
        : effortLabel !== undefined && triggerSpeedLabel !== undefined
          ? t('trigger.ariaEffortSpeed', { model: modelLabel, effort: effortLabel, speed: triggerSpeedLabel })
          : effortLabel !== undefined
            ? t('trigger.ariaEffort', { model: modelLabel, effort: effortLabel })
            : triggerSpeedLabel !== undefined
              ? t('trigger.ariaSpeed', { model: modelLabel, speed: triggerSpeedLabel })
              : t('trigger.aria', { model: modelLabel })
  const renderModelLabel = (
    provider: ModelLabelOwner['provider'], model: ModelLabelOwner['model'],
    placement: ModelLabelOwner['placement'], selected: boolean,
  ) => (
    <span data-provider-id={provider.id} data-model-id={model.id}>
      {renderSlot('conversation.input.model.label', {
        provider, model, placement, selected,
      }, {
        fallback: model.badge === undefined ? model.name : (
          <span className={css.badgedName}>
            {placement === 'trigger' ? <><Tag className={css.badge} tone={model.badge.tone}>{resolveText(model.badge.text)}</Tag>{' '}</> : null}
            <span className={css.badgedNameText}>{model.name}</span>
            {placement === 'trigger' ? null : <>{' '}<Tag className={css.badge} tone={model.badge.tone}>{resolveText(model.badge.text)}</Tag></>}
          </span>
        ),
      })}
    </span>
  )
  const mark = (route: string, size: number, model?: ModelLabelOwner['model']) => (
    <span className={css.mark} aria-hidden="true">
      {renderSlot('conversation.input.model.icon', { provider: route, size, ...(model && { model }) },
        { fallback: <IconDataOutlineRegular size={size} /> })}
    </span>
  )
  const empty = !catalog.length ? t('empty.models') : searching ? t('search.empty') : t('menu.noFavorites')
  return (
    <div ref={rootRef} className={css.root} onKeyDown={onKeyDown}
      onFocusCapture={(event) => { insidePress.current = event.nativeEvent }}
      onPointerDownCapture={(event) => { insidePress.current = event.nativeEvent }}
      onMouseDownCapture={(event) => { insidePress.current = event.nativeEvent }}
      onMouseDown={(event) => {
        const target = event.target as HTMLElement
        // WebKit can focus the composer before the trigger click, dismissing and reopening the menu.
        if (open && event.button === 0 && triggerRef.current?.contains(target)) {
          event.preventDefault()
          return
        }
        if (menuRef.current?.contains(target) && !detail && !target.closest('input, a, select, textarea, [contenteditable], [tabindex="0"]:not(button), [role="button"]')) {
          event.preventDefault()
        }
      }}>
      <button
        ref={triggerRef}
        type="button"
        className={css.trigger}
        style={anchorStyle}
        aria-label={triggerAria}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={open ? `${id}-menu` : undefined}
        title={triggerLabel}
        aria-busy={busy}
        data-selection-focus={selectionFocus ? '' : undefined}
        onBlur={() => { setSelectionFocus(false) }}
        disabled={locked}
        onClick={() => {
          if (open) {
            close(true)
          } else {
            show()
          }
        }}
      >
        {showTeam
          ? <span className={css.triggerIcon}>{renderSlot('conversation.input.model.teamIcon', { size: 16 }, { fallback: <IconDataOutlineRegular size={16} /> })}</span>
          : currentChoice ? mark(currentChoice.group.id, 16, currentChoice.model) : <IconDataOutlineRegular size={16} />}
        <span className={css.triggerLabel}>
          {currentChoice === undefined ? modelLabel : renderModelLabel(currentChoice.group.provider, currentChoice.model, 'trigger', true)}
        </span>
        {showTeam && <span className={css.teamIcon}>{renderSlot('conversation.input.model.teamIcon', { size: 14 })}</span>}
        {effortLabel !== undefined && <span className={css.triggerEffort}>{effortLabel}</span>}
        {triggerSpeedLabel !== undefined && <span className={css.triggerEffort}>{triggerSpeedLabel}</span>}
        {busy
          ? <StateDot state="ongoing" />
          : <IconChevronDownOutlineRegular className={clsx(css.chevron, open && css.chevronOpen)} />}
      </button>

      {open && <Portal>
        <MenuSurface ref={menuRef} data-model-menu="" tabIndex={-1} id={`${id}-menu`}
          className={clsx(css.menu, detail && css.detail)} style={anchorStyle}
          role={detail ? 'group' : 'dialog'} aria-label={detail?.title ?? t('menu.aria')}
          aria-busy={state.status === 'loading' || busy}>
          {detail ? (
            <div className={clsx(css.detailBody, 'scrollable')}>
              <button type="button" className={css.back} onClick={() => { returnPane.current = detail.key; setDetail(null) }}>
                <IconChevronLeftOutlineRegular size={16} />{detail.title}
              </button>
              {renderSlot('conversation.input.model.pane', controls, { entryKey: detail.key })}
            </div>
          ) : <>
            <div className={css.columns}>
              <div className={css.picker}>
                {!searching && <div className={css.rail} data-options="rail">
                  <div className={css.providers}>
                    <Tooltip label={t('menu.favorites')} side="left" portal>
                      <button type="button" aria-label={t('menu.favorites')} aria-pressed={selectedProvider === null}
                        onClick={() => { switchProvider(null) }}><Star size={18} filled={selectedProvider === null} /></button>
                    </Tooltip>
                    <hr />
                    {routes.map(group => <Tooltip key={group.id} label={group.provider.name} side="left" portal>
                      <button type="button" aria-label={group.provider.name} aria-pressed={selectedProvider === group.id}
                        onClick={() => { switchProvider(group.id) }}>
                        {mark(group.id, 18)}
                      </button>
                    </Tooltip>)}
                  </div>
                  {renderSlot('conversation.input.model.manage', { label: t('menu.manage'), dismiss: controls.dismiss })}
                </div>}
                <div className={css.models}>
                  <div className={css.searchHeading}>
                    <div className={css.searchBox}>
                      <IconSearchOutlineRegular size={14} />
                      <input ref={searchRef} type="text" role="searchbox" aria-label={t('search.placeholder')}
                        aria-controls={`${id}-models`} aria-activedescendant={active ? `${id}-model-${activeIndex}` : undefined}
                        placeholder={t('search.placeholder')} value={query} autoComplete="off"
                        onChange={(event) => { changeQuery(event.target.value) }} />
                      {query !== '' && <button type="button" className={css.clear} aria-label={t('search.clear')}
                        onClick={() => { changeQuery(''); searchRef.current?.focus() }}><IconCloseFillRegular size={13} /></button>}
                    </div>
                  </div>
                  <div id={`${id}-models`} data-options="models" className={clsx(css.list, 'scrollable')}
                    role="radiogroup" aria-label={t('menu.model')}>
                    {state.status === 'loading' && catalog.length === 0 && (
                      <div className={css.status} role="status" aria-label={t('status.loading')}><StateDot state="ongoing" /></div>
                    )}
                    {state.error !== null && lastActionRef.current === 'load' && (
                      <div className={css.error}>
                        <span>{t('error.action', { message: state.error })}</span>
                        <button type="button" className={css.retry} onClick={reload}>{t('retry')}</button>
                      </div>
                    )}
                    {state.failures.map(failure => (
                      <div className={css.warning} key={failure.id}>
                        <span>{t('warning.groupLoad', { name: failure.id === 'deepseek-account' ? t('provider.account') : failure.name, message: failure.message })}</span>
                        <button type="button" className={css.retry} onClick={reload}>{t('retry')}</button>
                      </div>
                    ))}
                    {results.map((item, position) => {
                      const { key, group, model } = item
                      const selected = currentChoice?.key === key
                      const favorite = favorites.has(key)
                      const action = t(favorite ? 'menu.unpin' : 'menu.pin', { name: model.name })
                      const loading = !selected && pending?.provider === group.id && pending.model === model.id
                      return <div className={css.row} key={key} data-selected={selected ? '' : undefined}
                        data-highlighted={active === item ? '' : undefined}
                        onMouseMove={() => { if (item !== active) setHighlighted(key) }}>
                        <button type="button" role="radio" aria-checked={selected} id={`${id}-model-${position}`}
                          className={css.model} data-choice={position} tabIndex={active === item ? 0 : -1}
                          title={`${group.provider.name} · ${model.id}`} disabled={disabled}
                          onFocus={() => { setHighlighted(key) }} onClick={() => { choose(item) }}>
                          {mark(group.id, 16, model)}
                          <span className={css.name}>{renderModelLabel(group.provider, model, 'option', selected)}</span>
                          {(searching || selectedProvider === null) && routes.length > 1 &&
                            <span className={css.routeHint}>{group.provider.name}</span>}
                          {loading ? <StateDot state="ongoing" /> : selected && <IconCheckOutlineRegular size={14} className={css.checkIcon} />}
                        </button>
                        <Tooltip label={action} side="top" portal>
                          <button type="button" className={css.star} aria-pressed={favorite} aria-label={action}
                            data-subtle={selectedProvider === null && !searching ? '' : undefined}
                            onClick={() => {
                              saveFavorites(favorite ? [...favorites].filter(value => value !== key) : [...favorites, key])
                            }}>
                            <Star filled={favorite} />
                          </button>
                        </Tooltip>
                      </div>
                    })}
                    {state.status !== 'loading' && !results.length && <div className={css.empty} role="status">{empty}</div>}
                  </div>
                </div>
              </div>
              <div className={css.options}>
                <div className={css.optionsHeading}>
                  <span className={css.sectionTitle}>{t('menu.effort')}</span>
                  {currentChoice && <span className={css.current} title={currentChoice.model.name}>
                    {renderModelLabel(currentChoice.group.provider, currentChoice.model, 'menu', true)}
                  </span>}
                </div>
                <div className={clsx(css.levels, 'scrollable')} data-options="effort">
                  <div role="radiogroup" aria-label={t('menu.effort')}>
                    {efforts.map((level, index) => {
                      const checked = effectiveEffort === level.id
                      return <button type="button" role="radio" key={level.id} aria-checked={checked}
                        disabled={disabled} className={css.level} title={level.description}
                        onClick={() => {
                          if (state.current && !checked) submit({ ...state.current, reasoningEffort: level.id }, 'effort')
                        }}>
                        <EffortMeter id={level.id} index={index} total={efforts.length} />
                        <span className={css.levelName}>{levelName(level)}</span>
                        {!checked && pending?.reasoningEffort === level.id ? <StateDot state="ongoing" />
                          : checked ? <IconCheckOutlineRegular size={14} className={css.checkIcon} />
                            : level.id === reasoning?.defaultEffort && <small>{t('menu.default')}</small>}
                      </button>
                    })}
                    {!efforts.length && <div className={css.empty}>{t('empty.efforts')}</div>}
                  </div>
                  <div className={css.extra}>
                    {renderSlot('conversation.input.model.options', { ...controls, openPane: setDetail })}
                  </div>
                </div>
              </div>
            </div>
            <div className={css.footer}>
              {!!serviceTiers?.tiers.length && <div className={css.speed} data-options="speed"
                role="radiogroup" aria-label={t('menu.speed')}>
                {serviceTiers.tiers.map(tier => <button type="button" role="radio" key={tier.id}
                  aria-checked={tier.id === effectiveSpeed} disabled={disabled} onClick={() => {
                    if (state.current && tier.id !== effectiveSpeed) submit({ ...state.current, serviceTier: tier.id }, 'speed')
                  }}>
                  {tier.id !== effectiveSpeed && pending?.serviceTier === tier.id ? <StateDot state="ongoing" /> : tier.id !== 'default' && <Bolt />}
                  {speedName(tier)}
                </button>)}
              </div>}
              {renderSlot('conversation.input.model.permission', { locked: controls.locked, inModelPicker: true })}
            </div>
          </>}
        </MenuSurface>
      </Portal>}
      {toast !== null && (
        <Toast
          key={toast.seq}
          text={toast.text}
          icon={<IconWarningOutlineRegular />}
          anchor={rootRef.current?.closest<HTMLElement>('[data-composer-card]') ?? null}
          onDone={dismissToast}
        />
      )}
    </div>
  )
}
