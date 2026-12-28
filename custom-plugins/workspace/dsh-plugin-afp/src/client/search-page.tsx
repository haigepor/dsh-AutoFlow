/** @jsxRuntime classic */
/** @jsx React.createElement */
/** @jsxFrag React.Fragment */
/** Unified AFP Find Images workbench aligned with Visual Curator: Skill selector, compact 2-row command card,
 * dual metadata/visual-triage workflows, 3:4 movie poster cards, floating selection dock, and contextual Inspector.
 */
import * as ReactDom from 'react-dom'
import { AFP_CURATION_SKILLS, getAfpCurationSkill } from '../shared/afp-curation-skills.js'
import { createAfpSearchInput } from './afp-search-input.js'
import { formatTaskProgress } from './afp-task-progress.js'
import { createDiagnosticsPanel } from './afp-diagnostics-panel.js'
import { createHeroModal } from './hero-modal.tsx'
import { createSelectField } from './select-field.tsx'
import { createInspectorPane, createInspectorWidthHook } from './inspector-pane.tsx'
import type { AfpGalleryComponents } from './gallery.tsx'
import {
  hasAfpCredentials,
  type AfpPosterContentTypeFilter,
  type AfpPosterLanguageFilter,
  type AfpSearchMode,
  type AfpSkillId,
  type AfpState,
  type AfpStore,
  type AfpText,
} from './contract.ts'

const LANGUAGES = ['en', 'fr', 'es', 'ar', 'de', 'pt'] as const
const POSTER_LANGUAGES: readonly AfpPosterLanguageFilter[] = ['all', 'english', 'french', 'multilingual']
const POSTER_GENRES: readonly AfpPosterContentTypeFilter[] = ['all', 'theatrical-feature', 'animation', 'documentary', 're-release', 'streaming']
const TARGET_PRESETS = [5, 10, 20, 30] as const
const TARGET_MIN = 1
const TARGET_MAX = 100

const RUN_DOT_STATES: Record<string, 'ongoing' | 'done' | 'idle' | 'error'> = {
  running: 'ongoing',
  ready: 'done',
  paused: 'idle',
  failed: 'error',
}

/** @param React Shared React runtime. @param ui Shared primitives. @param t Locale lookup. @param store Shared AFP store. @param gallery Shared gallery surfaces. @returns Unified Find Images page component. */
export function createSearchPage(
  React: typeof import('react'),
  ui: typeof import('@deepseek-ai/dsh-client-ui-primitives/client'),
  t: AfpText,
  store: AfpStore,
  gallery: AfpGalleryComponents,
) {
  const { Button, Checkbox, Input, Menu, SegmentedTabs, StateDot, Tag, Tooltip } = ui
  const HeroModal = createHeroModal(React, ui)
  const SelectField = createSelectField(React, ui)
  const InspectorPane = createInspectorPane(React, ui)
  const useInspectorWidth = createInspectorWidthHook(React)
  const SearchInput = createAfpSearchInput(React, { ...ui, createPortal: ReactDom.createPortal }, ui, t) as import('react').ComponentType<{
    value: string
    enabled: boolean
    onChange: (value: string) => void
  }>
  const DiagnosticsPanel = createDiagnosticsPanel(React, ui, t, store) as import('react').ComponentType<{
    runId: string
    initiallyOpen?: boolean
    standalone?: boolean
  }>

  function TargetCountField({
    value,
    disabled,
    onChange,
  }: {
    value: number
    disabled: boolean
    onChange: (next: number) => void
  }) {
    const [open, setOpen] = React.useState(false)
    const [draft, setDraft] = React.useState(String(value))
    const inputId = React.useId()
    React.useEffect(() => {
      if (open) setDraft(String(value))
    }, [open, value])
    const parsed = Number(draft.trim())
    const validDraft = /^\d+$/.test(draft.trim()) && parsed >= TARGET_MIN && parsed <= TARGET_MAX
    const applyCustom = () => {
      if (!disabled && validDraft) {
        onChange(parsed)
        setOpen(false)
      }
    }
    const labelText = t('targetPassedCount').replace('{count}', String(value))
    if (!Menu) {
      return <SelectField
        label={t('targetPerCategory')}
        value={String(value)}
        disabled={disabled}
        options={[...new Set([...TARGET_PRESETS, value])].sort((a, b) => a - b).map(count => ({
          value: String(count),
          label: t('targetPassedCount').replace('{count}', String(count)),
        }))}
        onChange={next => onChange(Number(next))}
      />
    }
    return <Menu
      className="afp-select"
      listClassName="afp-menu afp-target-count-menu"
      portal
      minWidthFromAnchor
      open={open}
      onClose={() => setOpen(false)}
      selectedId={String(value)}
      items={TARGET_PRESETS.map(count => ({
        id: String(count),
        label: t('targetPassedCount').replace('{count}', String(count)),
        disabled,
      }))}
      onSelect={next => {
        const num = Number(next)
        if (Number.isInteger(num) && num >= TARGET_MIN && num <= TARGET_MAX) onChange(num)
        setOpen(false)
      }}
      anchor={<button
        type="button"
        className="afp-select-trigger"
        disabled={disabled}
        aria-label={t('targetPerCategory')}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen(current => !current)}>
        <span>{labelText}</span>
        {ui.IconChevronDownOutlineRegular ? <ui.IconChevronDownOutlineRegular size={12} aria-hidden="true" /> : '▾'}
      </button>}>
      <div className="afp-target-custom-row">
        <div className="afp-target-custom-head">
          <label htmlFor={inputId}>{t('targetCustom')}</label>
          <span>{t('targetRangeHint')}</span>
        </div>
        <div className="afp-target-custom-controls">
          <input
            id={inputId}
            className="afp-target-custom-input"
            type="number"
            min={TARGET_MIN}
            max={TARGET_MAX}
            step={1}
            inputMode="numeric"
            value={draft}
            placeholder={`${TARGET_MIN}–${TARGET_MAX}`}
            disabled={disabled}
            onChange={event => setDraft(event.target.value)}
            onKeyDown={event => {
              if (event.key === 'Enter') {
                event.preventDefault()
                event.stopPropagation()
                applyCustom()
              }
              if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
                event.preventDefault()
                event.stopPropagation()
                const base = Number(draft) || value
                const next = Math.max(TARGET_MIN, Math.min(TARGET_MAX, base + (event.key === 'ArrowUp' ? 1 : -1)))
                setDraft(String(next))
              }
            }}
          />
          <Button type="button" size="sm" variant="primary" disabled={disabled || !validDraft} onClick={applyCustom}>
            {t('apply')}
          </Button>
        </div>
      </div>
    </Menu>
  }

  return function SearchPage({
    state,
    onOpenAccount,
    onOpenSkills,
    onOpenPolicy,
    onOpenChanges,
  }: {
    state: AfpState
    onOpenAccount: () => void
    onOpenSkills?: (skillId: AfpSkillId) => void
    onOpenPolicy?: (scope: 'movie-poster' | 'global') => void
    onOpenChanges?: () => void
  }) {
    const activeSkill = getAfpCurationSkill(state.activeSkillId)
    const isVisual = state.searchMode === 'visual' && activeSkill.supportsVisualTriage
    const isMoviePoster = activeSkill.supportsMovieFilters

    const region = state.regions.search
    const data = region.data
    const loadingMore = region.loading && region.loadMode === 'more'
    const searching = region.loading && !loadingMore
    const accountMissing = state.account?.credentials !== undefined && !hasAfpCredentials(state.account)
    const selected = Object.values(state.selectedPhotos)
    const count = selected.length
    const readEnabled = Boolean(state.status?.features?.includes('read'))
    const refreshEnabled = Boolean(state.status?.features?.includes('refresh'))
    const writeEnabled = Boolean(state.status?.features?.includes('write'))
    const visionReady = Boolean(state.account?.visionConfigured)
    const visualReady = refreshEnabled && !accountMissing && hasAfpCredentials(state.account) && visionReady
    const canAdd = count > 0 && count <= 120 && !state.busy && !state.collectionSelecting && readEnabled && writeEnabled

    const runsRegion = state.regions.runs
    const runs = runsRegion.data?.items ?? []
    const reportRegion = state.regions.run
    const report = reportRegion.data
    const reportItems = report?.items ?? []
    const runSummary = report?.run
    const bindings = state.regions.collections.data?.bindings ?? []
    const boundCollection = activeSkill.category ? bindings.find(item => item.category === activeSkill.category) : undefined
    const targetCollectionName = boundCollection?.name || activeSkill.defaultCollection

    const inspectorId = React.useId()
    const statusTabsId = React.useId()
    const resultsPanelId = React.useId()
    const [batchMenuOpen, setBatchMenuOpen] = React.useState(false)
    const [runMenuOpen, setRunMenuOpen] = React.useState(false)
    const [runStripExpanded, setRunStripExpanded] = React.useState(false)
    const [filtersOpen, setFiltersOpen] = React.useState(false)
    const [moreCmdOpen, setMoreCmdOpen] = React.useState(false)
    const [batchDeleteMode, setBatchDeleteMode] = React.useState(false)
    const [selectedRunIds, setSelectedRunIds] = React.useState<Set<string>>(() => new Set())
    const [inspectorPanel, setInspectorPanel] = React.useState<'runs' | 'selection'>('runs')
    const [inspectorExpanded, setInspectorExpanded] = React.useState(false)
    const [diagnosticsOpen, setDiagnosticsOpen] = React.useState(false)
    const [resumeOpen, setResumeOpen] = React.useState(false)
    const [resumeDraft, setResumeDraft] = React.useState('')
    const [clientLangFilter, setClientLangFilter] = React.useState<AfpPosterLanguageFilter>('all')
    const { width, setWidth, dragging, setDragging } = useInspectorWidth()

    React.useEffect(() => {
      if (isVisual && !runsRegion.data && !runsRegion.loading) {
        void store.loadHistory('runs')
      }
    }, [isVisual, runsRegion.data, runsRegion.loading])

    React.useEffect(() => { setDiagnosticsOpen(false); setRunStripExpanded(false) }, [state.runId])

    const inspecting = state.tab === 'search' ? state.detail : null
    const inspectorOpen = Boolean(inspecting || state.selectionOpen || (isVisual && inspectorExpanded))

    const toggleInspector = () => {
      if (inspectorOpen) {
        if (inspecting) store.closePhoto()
        store.set({ selectionOpen: false })
        setInspectorExpanded(false)
      } else if (isVisual) {
        setInspectorPanel('runs')
        setInspectorExpanded(true)
        if (!runsRegion.data && !runsRegion.loading) void store.loadHistory('runs')
      } else {
        setInspectorPanel('selection')
        store.set({ selectionOpen: true })
      }
    }

    const effectiveTarget = state.targetPerCategory ?? activeSkill.defaultTarget
    const effectiveThreshold = state.threshold ?? state.skillDrafts?.[activeSkill.id]?.threshold ?? activeSkill.defaultThreshold
    const [thresholdDraft, setThresholdDraft] = React.useState(() => effectiveThreshold.toFixed(2))
    React.useEffect(() => { setThresholdDraft(effectiveThreshold.toFixed(2)) }, [effectiveThreshold])
    const commitThresholdDraft = () => {
      const next = Number(thresholdDraft.trim())
      if (Number.isFinite(next) && next >= 0.8 && next <= 1) {
        const rounded = Math.round(next * 100) / 100
        store.set({ threshold: rounded })
        setThresholdDraft(rounded.toFixed(2))
      } else {
        setThresholdDraft(effectiveThreshold.toFixed(2))
      }
    }
    const filterSummaryParts: string[] = []
    if (isVisual) filterSummaryParts.push(`≥ ${effectiveThreshold.toFixed(2)}`)
    if (isMoviePoster) {
      filterSummaryParts.push(t(`releaseWindow_${state.releaseWindowYears}`))
      if (state.posterLanguage !== 'all') filterSummaryParts.push(t(`posterLangShort_${state.posterLanguage}`))
      if (state.contentTypeFilter !== 'all') filterSummaryParts.push(t(`posterGenre_${state.contentTypeFilter}`))
    } else if (!isVisual && state.language) {
      filterSummaryParts.push(t(`language_${state.language}`))
    }
    const filterSummaryText = filterSummaryParts.length > 0
      ? `${t('commandFilters')} · ${filterSummaryParts.join(' · ')}`
      : t('commandFilters')
    const validVisualParams = Number.isInteger(effectiveTarget) && effectiveTarget >= 1 && effectiveTarget <= 1000
      && Number.isFinite(effectiveThreshold) && effectiveThreshold >= 0.8 && effectiveThreshold <= 1

    const submitCommand = (event: import('react').FormEvent) => {
      event.preventDefault()
      if (isVisual) {
        if (!visualReady || state.busy || !activeSkill.category || !validVisualParams) return
        setInspectorPanel('runs')
        setInspectorExpanded(true)
        void store.invoke('refresh', {
          categories: [activeSkill.category],
          targetPerCategory: effectiveTarget,
          threshold: effectiveThreshold,
        })
        return
      }
      const useSkill = activeSkill.id !== 'news-search'
      void store.searchPhotos({ useSkill })
    }

    const filteredMetadataItems = (() => {
      const items = data?.items ?? []
      if (!isMoviePoster || clientLangFilter === 'all') return items
      return items.filter(item => {
        const lang = item.moviePosterMetadata?.posterLanguage
        return !lang || lang === 'unknown' || lang === clientLangFilter
      })
    })()

    const filteredReportItems = (() => {
      if (!isMoviePoster || clientLangFilter === 'all') return reportItems
      return reportItems.filter(item => {
        const lang = String(item.evidence?.posterLanguage ?? item.moviePosterMetadata?.posterLanguage ?? '')
        return !lang || lang === 'unknown' || lang === clientLangFilter
      })
    })()

    const selectAllLoaded = () => {
      const source = isVisual ? filteredReportItems.filter(item => item.keep === true && !item.requestFailed) : filteredMetadataItems
      for (const item of source) store.selectPhoto(item)
    }

    const summaryTotals = runSummary ? runSummary.categories.reduce((acc, row) => {
      const reviewed = row.pixelReviewed ?? Math.max(0, row.reviewed - (row.requestFailures ?? 0))
      return {
        reviewed: acc.reviewed + reviewed,
        kept: acc.kept + row.kept,
        rejected: acc.rejected + Math.max(0, reviewed - row.kept),
        failed: acc.failed + (row.requestFailures ?? 0),
        target: acc.target + row.target,
      }
    }, { reviewed: 0, kept: 0, rejected: 0, failed: 0, target: 0 }) : null

    const decisionCount = (decision: 'all' | 'kept' | 'rejected' | 'failed') => {
      if (!summaryTotals) return null
      if (decision === 'all') return summaryTotals.reviewed + summaryTotals.failed
      if (decision === 'kept') return summaryTotals.kept
      if (decision === 'rejected') return summaryTotals.rejected
      return summaryTotals.failed
    }

    const decisionItems = (['all', 'kept', 'rejected', 'failed'] as const).map(decision => {
      const total = decisionCount(decision)
      return {
        value: decision,
        id: `${statusTabsId}-${decision}`,
        panelId: resultsPanelId,
        label: <>{t(`filter_${decision}`)}{total !== null ? <> <span className="afp-count">{total}</span></> : null}</>,
      }
    }) as [
      { value: 'all' | 'kept' | 'rejected' | 'failed'; id: string; panelId: string; label: import('react').ReactNode },
      ...{ value: 'all' | 'kept' | 'rejected' | 'failed'; id: string; panelId: string; label: import('react').ReactNode }[],
    ]

    const addButton = <Button
      type="button"
      variant="ghost"
      size="sm"
      disabled={!canAdd}
      aria-label={t('addFavorites')}
      onClick={() => store.openAddFavorites()}>
      {ui.IconFolderOpenOutlineRegular ? <ui.IconFolderOpenOutlineRegular size={14} /> : null}
      {t('addFavorites')}
    </Button>

    const addTooltipLabel = t(count > 120 ? 'favoritesSelectionLimit' : !writeEnabled ? 'favoritesPermissionsRequired' : 'addFavorites')
    const canSubmit = isVisual
      ? (visualReady && !state.busy && Boolean(activeSkill.category) && validVisualParams)
      : (Boolean(state.queryDraft.trim() || activeSkill.id !== 'news-search') && !searching && readEnabled)
    const submitBusy = isVisual ? state.busy : searching

    const inspectorMode: 'detail' | 'runs' | 'selection' = inspecting
      ? 'detail'
      : (state.selectionOpen && inspectorPanel === 'selection' && !isVisual)
        ? 'selection'
        : (state.selectionOpen && inspectorPanel === 'selection')
          ? 'selection'
          : (isVisual ? 'runs' : 'selection')

    const canDownloadSelected = count > 0 && !state.busy && !state.collectionSelecting && readEnabled
    const activeTaskFor = (id: string) => (state.status?.tasks ?? []).find(task => task.runId === id && task.feature === 'refresh')
    const activeVisualRun = Boolean(isVisual && ((state.runId && (activeTaskFor(state.runId) || runSummary?.status === 'running')) || submitBusy))
    const runningRunsCount = runs.filter(item => item.status === 'running' || Boolean(activeTaskFor(item.id))).length
    const deletableRuns = runs.filter(item => item.status !== 'running' && !activeTaskFor(item.id))
    const selectedDeletable = deletableRuns.filter(item => selectedRunIds.has(item.id))
    const allDeletableSelected = deletableRuns.length > 0 && selectedDeletable.length === deletableRuns.length
    const toggleRunSelected = (id: string, checked: boolean) => {
      setSelectedRunIds(current => {
        const next = new Set(current)
        if (checked) next.add(id)
        else next.delete(id)
        return next
      })
    }
    const moreRow = React.useRef<HTMLDivElement>(null)
    const currentRegion = isVisual ? reportRegion : region
    const canLoadMore = state.tab === 'search' && currentRegion.data?.hasMore && !currentRegion.loading && !currentRegion.error
    const loadNext = () => isVisual
      ? store.openRun(state.runId, { category: state.reportCategory, decision: state.reportFilter, more: true })
      : store.searchPhotos({ more: true })

    React.useEffect(() => {
      const row = moreRow.current
      if (!row || !canLoadMore || typeof IntersectionObserver !== 'function') return
      let observing = true
      const observer = new IntersectionObserver(entries => {
        if (observing && entries.some(entry => entry.isIntersecting)) {
          observing = false
          observer.disconnect()
          void loadNext()
        }
      }, { root: row.closest('.afp-search-page'), rootMargin: '0px 0px 160px' })
      observer.observe(row)
      return () => { observing = false; observer.disconnect() }
    }, [canLoadMore, isVisual, currentRegion.data, state.runId, state.reportCategory, state.reportFilter, clientLangFilter])
    const pagination = currentRegion.error && currentRegion.loadMode === 'more' ? (
      <div className="afp-notice afp-row" role="alert">
        <span>{t('loadMoreFailed')}</span>
        <Button variant="ghost" size="sm" className="afp-pill-btn" onClick={() => { void loadNext() }}>{t('retry')}</Button>
      </div>
    ) : currentRegion.data?.hasMore && !currentRegion.error ? (
      <div className="afp-load-row" ref={moreRow}>
        <Button
          variant="outline"
          disabled={currentRegion.loading}
          aria-busy={currentRegion.loading}
          onClick={() => { void loadNext() }}>
          {currentRegion.loading ? <StateDot state="ongoing" size={14} /> : null}
          {t('loadMore')}
        </Button>
        {currentRegion.loading && currentRegion.loadMode === 'more' ? <span className="afp-sr-only" role="status">{t('loading')}</span> : null}
      </div>
    ) : null
    const keptReportItems = filteredReportItems.filter(item => item.keep === true && !item.requestFailed)
    const currentRunLive = Boolean(state.runId && activeTaskFor(state.runId))
    const openChangesForRun = () => {
      if (state.runId && activeSkill.category) {
        store.set({ selected: [activeSkill.category] })
      }
      onOpenChanges?.()
    }
    const startBatchDownload = (photos: typeof filteredReportItems) => {
      if (!photos.length || !readEnabled || state.busy) return
      const nextSelected: Record<string, typeof photos[number]> = {}
      for (const item of photos) nextSelected[item.id] = item
      store.set({ selectedPhotos: nextSelected, collectionAction: 'download' })
    }

    return <div
      className="afp-split-page afp-vc-search-page"
      data-inspector-open={inspectorOpen}
      data-dragging={dragging || undefined}
      style={{ '--afp-inspector': `${width}px` } as import('react').CSSProperties}>
      <div className="afp-page afp-search-page" aria-busy={isVisual ? reportRegion.loading : region.loading}>
        <header className="afp-topbar">
          <div className="afp-topbar-title">
            <h2>{t('tab_search')}</h2>
          </div>
          <div className="afp-topbar-actions">
            {onOpenSkills ? <Button
              type="button"
              size="sm"
              variant="ghost"
              onClick={() => onOpenSkills(activeSkill.id as AfpSkillId)}>
              {ui.IconSkillOutlineRegular ? <ui.IconSkillOutlineRegular size={14} /> : null}
              {t('manageSkills')}
            </Button> : null}
            {isVisual && state.runId ? <Button
              type="button"
              size="sm"
              variant="ghost"
              onClick={() => setDiagnosticsOpen(true)}>
              {t('executionDetails')}
            </Button> : null}
            {Tooltip ? <Tooltip label={addTooltipLabel} side="bottom" portal>{addButton}</Tooltip> : addButton}
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="afp-inspector-toggle"
              aria-controls={inspectorId}
              aria-expanded={inspectorOpen}
              title={t(inspectorOpen ? 'hideSidebar' : 'showSidebar')}
              onClick={toggleInspector}>
              {ui.IconPanelLeftOutlineRegular ? <ui.IconPanelLeftOutlineRegular size={14} className="afp-panel-icon" /> : null}
              {t(isVisual ? 'runHistory' : 'selectionList')}
              {!isVisual && count > 0 ? <span className="afp-count">{count}</span> : null}
              {isVisual && runs.length > 0 ? <span className="afp-count">{runsRegion.data?.total ?? runs.length}</span> : null}
            </Button>
          </div>
        </header>

        {/* Compact 2-Row Single-Surface Command Card (Visual Curator Pattern) */}
        <form className="afp-command afp-search-bar" onSubmit={submitCommand}>
          <div className="afp-command-input-row">
            <SearchInput value={state.queryDraft} enabled={state.tab === 'search'} onChange={queryDraft => store.set({ queryDraft })} />
            <Button
              className="afp-command-submit"
              variant="primary"
              type="submit"
              aria-busy={submitBusy}
              disabled={!canSubmit}>
              {submitBusy ? <StateDot state="ongoing" size={14} /> : ui.IconSearchOutlineRegular ? <ui.IconSearchOutlineRegular size={15} /> : null}
              {t(isVisual ? 'startRefresh' : 'search')}
            </Button>
          </div>

          <div className="afp-skill-command-controls">
            <div className="afp-skill-command-group">
              <div className="afp-skill-picker-wrap">
                {ui.IconSkillOutlineRegular ? <span className="afp-skill-picker-icon" aria-hidden="true"><ui.IconSkillOutlineRegular size={14} /></span> : null}
                <SelectField
                  label={t('curationSkillLabel')}
                  value={activeSkill.id}
                  options={AFP_CURATION_SKILLS.map(skill => ({ value: skill.id, label: t(`skillName_${skill.id}`) }))}
                  onChange={next => {
                    setClientLangFilter('all')
                    store.selectSkill(next as AfpSkillId)
                  }}
                />
              </div>

              {activeSkill.supportsVisualTriage ? <SelectField
                label={t('executionModeLabel')}
                value={state.searchMode}
                options={[
                  { value: 'visual', label: t('searchMode_visual') },
                  { value: 'metadata', label: t('searchMode_metadata') },
                ]}
                onChange={next => {
                  const mode = next as AfpSearchMode
                  store.set({ searchMode: mode })
                  if (mode === 'visual') {
                    setInspectorPanel('runs')
                    setInspectorExpanded(true)
                    if (!runsRegion.data && !runsRegion.loading) void store.loadHistory('runs')
                  }
                }}
              /> : null}

              {activeSkill.supportsVisualTriage ? <TargetCountField
                value={effectiveTarget}
                disabled={submitBusy}
                onChange={next => store.set({ targetPerCategory: next })}
              /> : null}

              <button
                type="button"
                className="afp-command-filter-btn"
                aria-expanded={filtersOpen}
                onClick={() => setFiltersOpen(current => !current)}>
                <span>{filterSummaryText}</span>
                {ui.IconChevronDownOutlineRegular ? <ui.IconChevronDownOutlineRegular size={12} aria-hidden="true" /> : '▾'}
              </button>
            </div>

            <div className="afp-skill-command-right">
              {activeSkill.category ? <button
                type="button"
                className="afp-command-link-btn"
                disabled={state.busy}
                aria-label={t('manageCategoryBinding') + ' · ' + t(activeSkill.category)}
                title={targetCollectionName || t('manageCategoryBinding')}
                onClick={() => { void store.openBinding(activeSkill.category!) }}>
                {ui.IconFolderOpenOutlineRegular ? <ui.IconFolderOpenOutlineRegular size={13} aria-hidden="true" /> : null}
                <span>{targetCollectionName || t('manageCategoryBinding')}</span>
              </button> : null}

              {Menu ? <Menu
                portal
                align="end"
                compact
                autoFocus
                open={moreCmdOpen}
                onClose={() => setMoreCmdOpen(false)}
                items={[
                  ...(isVisual ? [{ id: 'resume', label: t('resumeRun') }] : []),
                  ...(onOpenPolicy ? [{ id: 'policy', label: t('viewAdmissionPolicy') }] : []),
                  ...(onOpenSkills ? [{ id: 'skills', label: t('manageSkills') }] : []),
                ]}
                onSelect={action => {
                  setMoreCmdOpen(false)
                  if (action === 'resume') setResumeOpen(current => !current)
                  else if (action === 'policy') onOpenPolicy?.(isMoviePoster ? 'movie-poster' : 'global')
                  else if (action === 'skills') onOpenSkills?.(activeSkill.id as AfpSkillId)
                }}
                anchor={<Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  className="afp-command-more-btn"
                  aria-label={t('moreCommandActions')}
                  aria-haspopup="menu"
                  aria-expanded={moreCmdOpen}
                  onClick={() => setMoreCmdOpen(current => !current)}>
                  {ui.IconEllipsisOutlineRegular ? <ui.IconEllipsisOutlineRegular size={14} /> : '⋯'}
                </Button>}
              /> : null}
            </div>
          </div>

          {filtersOpen ? <div className="afp-command-filter-drawer">
            {isVisual ? <div className="afp-command-filter-item">
              <span className="afp-command-filter-label">{t('threshold')}</span>
              <input
                className="afp-threshold-input"
                type="number"
                min={0.8}
                max={1}
                step={0.01}
                aria-label={t('threshold')}
                value={thresholdDraft}
                onChange={event => {
                  const raw = event.target.value
                  setThresholdDraft(raw)
                  const next = Number(raw.trim())
                  if (raw.trim() !== '' && Number.isFinite(next) && next >= 0.8 && next <= 1) {
                    store.set({ threshold: Math.round(next * 100) / 100 })
                  }
                }}
                onBlur={commitThresholdDraft}
                onKeyDown={event => {
                  if (event.key === 'Enter') {
                    event.preventDefault()
                    commitThresholdDraft()
                  }
                }}
              />
            </div> : null}

            {isMoviePoster ? <>
              <div className="afp-command-filter-item">
                <span className="afp-command-filter-label">{t('posterLanguageLabel')}</span>
                <SelectField
                  label={t('posterLanguageLabel')}
                  value={state.posterLanguage}
                  options={POSTER_LANGUAGES.map(lang => ({ value: lang, label: t(`posterLang_${lang}`) }))}
                  onChange={next => {
                    const lang = next as AfpPosterLanguageFilter
                    store.set({ posterLanguage: lang })
                    setClientLangFilter(lang)
                  }}
                />
              </div>
              <div className="afp-command-filter-item">
                <span className="afp-command-filter-label">{t('releaseWindowLabel')}</span>
                <SelectField
                  label={t('releaseWindowLabel')}
                  value={String(state.releaseWindowYears)}
                  options={[
                    { value: '2', label: t('releaseWindow_2') },
                    { value: '1', label: t('releaseWindow_1') },
                    { value: '5', label: t('releaseWindow_5') },
                    { value: '0', label: t('releaseWindow_0') },
                  ]}
                  onChange={next => store.set({ releaseWindowYears: Number(next) })}
                />
              </div>
              <div className="afp-command-filter-item">
                <span className="afp-command-filter-label">{t('posterGenreLabel')}</span>
                <SelectField
                  label={t('posterGenreLabel')}
                  value={state.contentTypeFilter}
                  options={POSTER_GENRES.map(genre => ({ value: genre, label: t(`posterGenre_${genre}`) }))}
                  onChange={next => store.set({ contentTypeFilter: next as AfpPosterContentTypeFilter })}
                />
              </div>
            </> : !isVisual ? <div className="afp-command-filter-item">
              <span className="afp-command-filter-label">{t('searchLanguage')}</span>
              <SelectField
                label={t('searchLanguage')}
                value={state.language}
                options={[{ value: '', label: t('deploymentDefault') }, ...LANGUAGES.map(language => ({ value: language, label: t(`language_${language}`) }))]}
                onChange={language => store.set({ language })}
              />
            </div> : null}
          </div> : null}

          {isVisual && resumeOpen ? <div className="afp-command-body afp-resume-inline">
            <Input
              className="afp-input"
              value={resumeDraft}
              placeholder={t('resumePlaceholder')}
              aria-label={t('resumeRun')}
              onChange={event => setResumeDraft(event.target.value)}
            />
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="afp-pill-btn"
              disabled={!visualReady || state.busy || !resumeDraft.trim()}
              onClick={() => { void store.invoke('refresh', { runId: resumeDraft.trim() }) }}>
              {t('resume')}
            </Button>
          </div> : null}
        </form>

        {/* Visual mode prerequisite banner */}
        {isVisual && !visualReady ? <div className="afp-callout">
          {ui.IconSettingsOutlineRegular ? <ui.IconSettingsOutlineRegular size={16} aria-hidden="true" /> : null}
          <p>{t('refreshPrerequisite')}</p>
          <Button variant="outline" size="sm" className="afp-pill-btn" onClick={onOpenAccount}>{t('openAccountSettings')}</Button>
        </div> : null}

        {/* ==================== VISUAL TRIAGE MODE CONTENT ==================== */}
        {isVisual ? <>
          {runSummary ? <section className="afp-run-strip" data-expanded={runStripExpanded || undefined} aria-label={t('reportSummary')}>
            <div className="afp-run-summary">
              <div className="afp-run-meta">
                <StateDot state={RUN_DOT_STATES[runSummary.status] ?? 'idle'} />
                <span className="afp-run-status">{t(`runStatusShort_${runSummary.status}`)}</span>
                {summaryTotals ? <span className="afp-target-progress" role="status">
                  {`${t('filter_kept')} ${summaryTotals.kept} / ${summaryTotals.target}`}
                </span> : null}
                <span className="afp-run-sep" aria-hidden="true">·</span>
                <span className="afp-run-skill" title={t(`skillName_${activeSkill.id}`)}>{t(`skillName_${activeSkill.id}`)}</span>
                {targetCollectionName ? <Tag tone="neutral">{targetCollectionName}</Tag> : null}
              </div>
              <div className="afp-run-bar-controls">
                {currentRunLive && refreshEnabled ? <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={state.busy}
                  onClick={() => { void store.manageRuns('pause-run', [state.runId]) }}>
                  {t('stopRunShort')}
                </Button> : null}
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={!readEnabled || state.busy || !keptReportItems.length}
                  onClick={() => startBatchDownload(keptReportItems)}>
                  {t('batchDownloadKept')}
                </Button>
                {onOpenChanges ? <Button
                  type="button"
                  size="sm"
                  variant="primary"
                  onClick={openChangesForRun}>
                  {t('reviewInChanges')}
                </Button> : null}
                {Menu ? <Menu
                  portal
                  align="end"
                  compact
                  autoFocus
                  open={runMenuOpen}
                  onClose={() => setRunMenuOpen(false)}
                  items={[
                    { id: 'select-kept', label: t('selectAllKept'), disabled: !keptReportItems.length },
                    ...(count > 0 ? [{ id: 'clear-selection', label: t('clearSelection'), disabled: state.busy }] : []),
                    { id: 'diagnostics', label: t('executionDetails') },
                  ]}
                  onSelect={action => {
                    setRunMenuOpen(false)
                    if (action === 'select-kept') selectAllLoaded()
                    else if (action === 'clear-selection') store.clearSelection()
                    else if (action === 'diagnostics') setDiagnosticsOpen(true)
                  }}
                  anchor={<Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    className="afp-run-menu-btn"
                    aria-label={t('moreActions')}
                    aria-haspopup="menu"
                    aria-expanded={runMenuOpen}
                    onClick={() => setRunMenuOpen(current => !current)}>
                    {ui.IconEllipsisOutlineRegular ? <ui.IconEllipsisOutlineRegular size={14} /> : '⋯'}
                  </Button>}
                /> : null}
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  className="afp-run-expand-btn"
                  aria-expanded={runStripExpanded}
                  aria-label={t(runStripExpanded ? 'runDetailsCollapse' : 'runDetailsExpand')}
                  title={t(runStripExpanded ? 'runDetailsCollapse' : 'runDetailsExpand')}
                  onClick={() => setRunStripExpanded(current => !current)}>
                  {runStripExpanded
                    ? (ui.IconChevronUpOutlineRegular ? <ui.IconChevronUpOutlineRegular size={14} /> : '▴')
                    : (ui.IconChevronDownOutlineRegular ? <ui.IconChevronDownOutlineRegular size={14} /> : '▾')}
                </Button>
              </div>
            </div>
            {runStripExpanded ? <div className="afp-run-details">
              {runSummary.categories.map(row => {
                const reviewed = row.pixelReviewed ?? Math.max(0, row.reviewed - (row.requestFailures ?? 0))
                const rejected = Math.max(0, reviewed - row.kept)
                const failed = row.requestFailures ?? 0
                return <div key={row.category} className="afp-run-detail-tags">
                  <Tag tone="neutral">{t(row.category)}</Tag>
                  <span>{`${t('reviewedCount')} ${reviewed} · ${t('filter_kept')} ${row.kept}/${row.target} · ${t('filter_rejected')} ${rejected}${failed ? ` · ${t('requestFailures')} ${failed}` : ''}`}</span>
                </div>
              })}
              <div className="afp-run-detail-actions">
                <Button type="button" size="sm" variant="ghost" disabled={!keptReportItems.length} onClick={selectAllLoaded}>
                  {t('selectAllKept')}
                </Button>
              </div>
            </div> : null}
          </section> : null}

          {reportRegion.error && reportRegion.loadMode !== 'more' ? <div className="afp-notice afp-row" role="alert">
            <span>{t('regionReadFailed')}</span>
            <Button variant="ghost" size="sm" onClick={() => { if (state.runId) void store.openRun(state.runId, { category: state.reportCategory, decision: state.reportFilter }) }}>{t('retry')}</Button>
          </div> : null}

          <section className="afp-stack afp-results" aria-label={t('resultsHeading')}>
            <div className="afp-gallery-bar">
              <h3>{t('resultsHeading')}</h3>
            </div>
            {runSummary ? <div className="afp-filter-bar">
              {SegmentedTabs ? <SegmentedTabs
                className="afp-status-tabs"
                size="sm"
                label={t('decisionFilter')}
                value={state.reportFilter}
                onChange={decision => { void store.openRun(state.runId, { category: state.reportCategory, decision }) }}
                items={decisionItems}
              /> : null}
              {isMoviePoster ? <div className="afp-potential-filters" role="group" aria-label={t('posterLanguageLabel')}>
                {POSTER_LANGUAGES.map(lang => <Button
                  key={lang}
                  type="button"
                  size="sm"
                  variant="ghost"
                  aria-pressed={clientLangFilter === lang}
                  onClick={() => setClientLangFilter(lang)}>
                  {t(`posterLangShort_${lang}`)}
                </Button>)}
              </div> : null}
            </div> : null}

            <div id={resultsPanelId} role="tabpanel" aria-labelledby={`${statusTabsId}-${state.reportFilter}`}>
              {!report && !activeVisualRun && !reportRegion.loading && !reportRegion.error ? <div className="afp-empty">
                <span className="afp-empty-icon" aria-hidden="true">{ui.IconSkillOutlineRegular ? <ui.IconSkillOutlineRegular size={20} /> : null}</span>
                <p>{t(runs.length ? 'selectRunPrompt' : 'visualStartPrompt')}</p>
                {runs[0] ? <Button variant="outline" size="sm" onClick={() => { const latest = runs[0]; if (latest) void store.openRun(latest.id, { category: '', decision: 'all' }) }}>
                  {t('openLatestRun')}
                </Button> : null}
              </div> : null}

              {(report || activeVisualRun || reportRegion.loading) ? <>
                <gallery.ReportGallery
                  items={filteredReportItems}
                  selectedPhotos={state.selectedPhotos}
                  portrait={activeSkill.portraitCards}
                  dealing={activeVisualRun && (state.reportFilter === 'all' || filteredReportItems.length > 0) || (!report && reportRegion.loading)}
                  {...(state.runId ? { motionRunId: state.runId } : {})}
                  motionContext={`visual:${state.reportFilter}:${clientLangFilter}`}
                  motionActive={state.tab === 'search' && activeVisualRun && Boolean(report) && reportRegion.loadMode !== 'filter' && reportRegion.loadMode !== 'more'}
                  {...(inspecting?.id !== undefined ? { inspectedId: inspecting.id } : {})}
                  onInspect={photo => { void store.openPhoto(photo) }}
                />
                {pagination}
              </> : null}
            </div>
          </section>
        </> : <>
          {/* ==================== METADATA SEARCH MODE CONTENT ==================== */}
          {data ? <section className="afp-run-strip" aria-label={t('resultsHeading')}>
            <div className="afp-run-summary">
              <div className="afp-run-meta">
                <StateDot state={searching || loadingMore ? 'ongoing' : 'done'} />
                <span className="afp-run-status">{t('showingPhotos')} {filteredMetadataItems.length}</span>
                {state.submittedQuery ? <>
                  <span className="afp-run-sep" aria-hidden="true">·</span>
                  <span className="afp-run-skill" title={state.submittedQuery}>{state.submittedQuery}</span>
                </> : null}
                {state.language ? <Tag tone="neutral">{t(`language_${state.language}`)}</Tag> : null}
              </div>
              <div className="afp-run-bar-controls">
                {Menu ? <Menu
                  portal
                  align="end"
                  compact
                  autoFocus
                  open={batchMenuOpen}
                  onClose={() => setBatchMenuOpen(false)}
                  items={[
                    { id: 'select-loaded', label: t('selectAllLoaded'), disabled: !filteredMetadataItems.length || state.busy },
                    ...(count > 0 ? [{ id: 'clear', label: t('clearSelection'), disabled: state.busy }] : []),
                  ]}
                  onSelect={action => {
                    setBatchMenuOpen(false)
                    if (action === 'select-loaded') selectAllLoaded()
                    else if (action === 'clear') store.clearSelection()
                  }}
                  anchor={<Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    className="afp-run-menu-btn"
                    aria-label={t('moreActions')}
                    aria-haspopup="menu"
                    aria-expanded={batchMenuOpen}
                    onClick={() => setBatchMenuOpen(current => !current)}>
                    {ui.IconEllipsisOutlineRegular ? <ui.IconEllipsisOutlineRegular size={14} /> : '⋯'}
                  </Button>}
                /> : null}
              </div>
            </div>
          </section> : null}

          {data && isMoviePoster ? <div className="afp-filter-bar">
            <div className="afp-potential-filters" role="group" aria-label={t('posterLanguageLabel')}>
              {POSTER_LANGUAGES.map(lang => <Button
                key={lang}
                type="button"
                size="sm"
                variant="ghost"
                aria-pressed={clientLangFilter === lang}
                onClick={() => setClientLangFilter(lang)}>
                {t(`posterLangShort_${lang}`)}
              </Button>)}
            </div>
          </div> : null}

          {region.error && region.loadMode !== 'more' ? <div className="afp-notice afp-row" role="alert">
            <span>{t('regionReadFailed')}</span>
            <Button variant="ghost" size="sm" className="afp-pill-btn" onClick={() => { void store.searchPhotos({ useSkill: activeSkill.id !== 'news-search' }) }}>{t('retry')}</Button>
          </div> : null}

          {!data && !region.loading && !region.error ? <div className="afp-empty">
            <span className="afp-empty-icon" aria-hidden="true">{ui.IconSearchOutlineRegular ? <ui.IconSearchOutlineRegular size={20} /> : null}</span>
            <p>{t(accountMissing ? 'accountRequired' : 'searchPrompt')}</p>
            {accountMissing || !readEnabled ? <Button variant="outline" size="sm" className="afp-pill-btn" onClick={onOpenAccount}>{t('openAccountSettings')}</Button> : null}
          </div> : null}

          {(data || region.loading) ? <section className="afp-stack afp-results" aria-label={t('resultsHeading')}>
            <gallery.PhotoGrid
              items={filteredMetadataItems}
              selectedPhotos={state.selectedPhotos}
              portrait={activeSkill.portraitCards}
              dealing={searching || loadingMore}
              motionRunId={state.submittedQuery || 'search'}
              motionContext={`meta:${state.submittedSkillId}:${clientLangFilter}`}
              motionActive={state.tab === 'search' && !loadingMore}
              {...(inspecting?.id !== undefined ? { inspectedId: inspecting.id } : {})}
              onInspect={photo => { void store.openPhoto(photo) }}
              loading={loadingMore}
            />
            {pagination}
            {data?.paginationStopped ? <p className="afp-pagination-note" role="status">{t('paginationPaused')}</p> : null}
          </section> : null}
        </>}

        {/* Floating Bottom Selection Dock */}
        {count > 0 ? <div className="afp-selection-dock" role="region" aria-label={t('selectionList')}>
          <span className="afp-selection-dock-count">{t('selectedPhotoCount').replace('{count}', String(count))}</span>
          <span className="afp-param-divider" aria-hidden="true" />
          <Button size="sm" variant="primary" className="afp-pill-btn" disabled={!canAdd} onClick={() => store.openAddFavorites()}>
            {t('addFavorites')}
          </Button>
          <Button size="sm" variant="outline" className="afp-pill-btn" disabled={!canDownloadSelected} onClick={() => store.set({ collectionAction: 'download' })}>
            {t('downloadSelection')}
          </Button>
          <Button size="sm" variant="ghost" className="afp-pill-btn" disabled={state.busy} onClick={() => {
            setInspectorPanel('selection')
            store.closePhoto()
            store.set({ selectionOpen: true })
          }}>
            {t('selectionList')}
          </Button>
          <Button size="sm" variant="ghost" className="afp-pill-btn" disabled={state.busy} onClick={() => store.clearSelection()}>
            {t('clearSelection')}
          </Button>
        </div> : null}
      </div>

      {/* Contextual Right Inspector (Task List <-> Candidate Detail <-> Selection List) */}
      <InspectorPane
        id={inspectorId}
        open={inspectorOpen}
        width={width}
        dragging={dragging}
        onWidthChange={setWidth}
        onDraggingChange={setDragging}
        {...(inspectorMode === 'detail'
          ? {
            ariaLabel: t('photoDetails'),
            backLabel: t(isVisual ? 'backToRuns' : 'backToSelection'),
            onBack: () => {
              store.closePhoto()
              if (isVisual) { setInspectorPanel('runs'); setInspectorExpanded(true) }
              else { setInspectorPanel('selection'); store.set({ selectionOpen: true }) }
            },
          }
          : inspectorMode === 'runs'
            ? {
              title: t('runHistory'),
              headerActions: <>
                {runningRunsCount > 0 ? <span className="afp-running-count" role="status">
                  {t('runningCountLabel').replace('{count}', String(runningRunsCount))}
                </span> : null}
                {deletableRuns.length > 0 && refreshEnabled ? <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  disabled={state.busy}
                  onClick={() => {
                    setBatchDeleteMode(current => {
                      if (current) setSelectedRunIds(new Set())
                      return !current
                    })
                  }}>
                  {t(batchDeleteMode ? 'cancelBatchDelete' : 'batchDeleteRuns')}
                </Button> : null}
              </>,
            }
            : { title: `${t('selectionList')} (${count})` })}
        onClose={() => { store.closePhoto(); store.set({ selectionOpen: false }); setInspectorExpanded(false) }}
        t={t}>
        {inspectorMode === 'detail' && inspecting ? (
          <gallery.DetailContent photo={inspecting} report={isVisual} loading={state.regions.detail.loading} error={state.regions.detail.error} />
        ) : inspectorMode === 'runs' ? (
          <>
            {runsRegion.error ? <div className="afp-notice afp-row" role="alert">
              <span>{t('regionReadFailed')}</span>
              <Button size="sm" onClick={() => { void store.loadHistory('runs', { mode: 'manual' }) }}>{t('retry')}</Button>
            </div> : null}
            {batchDeleteMode && deletableRuns.length > 0 ? <div className="afp-session-batch-bar">
              <Button
                type="button"
                size="sm"
                variant="ghost"
                disabled={state.busy}
                onClick={() => setSelectedRunIds(allDeletableSelected ? new Set() : new Set(deletableRuns.map(item => item.id)))}>
                {t(allDeletableSelected ? 'clearReportSelection' : 'selectLoadedReports')}
              </Button>
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={state.busy || selectedDeletable.length === 0}
                onClick={() => {
                  const ids = selectedDeletable.map(item => item.id)
                  setBatchDeleteMode(false)
                  setSelectedRunIds(new Set())
                  void store.manageRuns('delete-run', ids)
                }}>
                {t('batchDeleteAction').replace('{count}', String(selectedDeletable.length))}
              </Button>
            </div> : null}
            {runs.length > 0 ? <ul className="afp-session-list" aria-label={t('runHistory')}>
              {runs.map(item => {
                const active = state.runId === item.id
                const live = activeTaskFor(item.id)
                const isRunning = item.status === 'running' || Boolean(live)
                const canDeleteItem = !isRunning && refreshEnabled
                const checked = selectedRunIds.has(item.id)
                const cats = item.run?.categories ?? []
                const primaryCategory = cats[0]?.category
                const matchedSkill = primaryCategory ? AFP_CURATION_SKILLS.find(skill => skill.category === primaryCategory) : undefined
                const skillTitle = matchedSkill ? t(`skillName_${matchedSkill.id}`) : (cats.map(c => t(c.category)).join(' · ') || t('runHistory'))
                const boundTarget = primaryCategory ? (bindings.find(b => b.category === primaryCategory)?.name || matchedSkill?.defaultCollection || '') : ''
                const keptTotal = cats.reduce((sum, row) => sum + row.kept, 0)
                const reviewedTotal = cats.reduce((sum, row) => sum + (row.pixelReviewed ?? row.reviewed), 0)
                const targetTotal = cats.reduce((sum, row) => sum + row.target, 0)
                const createdLabel = item.createdAt ? new Date(item.createdAt).toLocaleString() : t('dateUnknown')
                const activityText = isRunning
                  ? (formatTaskProgress(live?.progress, t) || `${t('reviewedCount')} ${reviewedTotal}`)
                  : createdLabel
                return <li
                  key={item.id}
                  className="afp-session-item"
                  data-active={active || undefined}
                  data-selected={(batchDeleteMode && checked) || undefined}
                  data-status={item.status}>
                  <div className="afp-session-row">
                    {batchDeleteMode && Checkbox ? <span className="afp-session-check">
                      <Checkbox
                        checked={checked}
                        disabled={!canDeleteItem || state.busy}
                        onChange={next => toggleRunSelected(item.id, next)}
                        label={[t('selectReport'), skillTitle, createdLabel].join(' · ')}
                      />
                    </span> : null}
                    <button
                      type="button"
                      className="afp-session-open"
                      aria-pressed={batchDeleteMode ? checked : active}
                      onClick={() => {
                        if (batchDeleteMode) {
                          if (canDeleteItem && !state.busy) toggleRunSelected(item.id, !checked)
                        } else {
                          void store.openRun(item.id, { category: '', decision: 'all' })
                        }
                      }}>
                      <span className="afp-session-head">
                        <span role="img" aria-label={t(`runStatusShort_${item.status}`)}>
                          <StateDot state={RUN_DOT_STATES[item.status] ?? 'idle'} />
                        </span>
                        <span className="afp-session-skill">{skillTitle}</span>
                        <span className="afp-session-state">{t(`runStatusShort_${item.status}`)}</span>
                        <span className="afp-session-progress">{`${keptTotal}/${targetTotal}`}</span>
                      </span>
                      <span className="afp-session-query" title={`${boundTarget || skillTitle} · ${createdLabel}`}>
                        {boundTarget || cats.map(c => t(c.category)).join(' · ')}
                      </span>
                      <span className="afp-session-activity" title={activityText}>
                        {isRunning ? <span className="afp-session-activity-label">{t('activityLivePrefix')}</span> : null}
                        {activityText}
                      </span>
                    </button>
                  </div>
                  {!batchDeleteMode ? <footer className="afp-session-footer">
                    <Button
                      type="button"
                      className="afp-session-execution"
                      size="sm"
                      variant="ghost"
                      onClick={() => { store.set({ runId: item.id }); setDiagnosticsOpen(true) }}>
                      {t('executionDetails')}
                    </Button>
                    {isRunning ? (
                      <Button
                        type="button"
                        className="afp-session-action"
                        size="sm"
                        variant="ghost"
                        disabled={state.busy || !refreshEnabled}
                        onClick={() => { void store.manageRuns('pause-run', [item.id]) }}>
                        {t('stopRunShort')}
                      </Button>
                    ) : (
                      <Button
                        type="button"
                        className="afp-session-action"
                        size="sm"
                        variant="ghost"
                        disabled={state.busy || !refreshEnabled}
                        onClick={() => { void store.manageRuns('delete-run', [item.id]) }}>
                        {t('deleteRunShort')}
                      </Button>
                    )}
                  </footer> : null}
                </li>
              })}
            </ul> : runsRegion.loading ? <ul className="afp-session-skeleton-list" role="status" aria-label={t('loading')}>
              {['s-1', 's-2', 's-3', 's-4'].map(id => <li key={id} className="afp-session-skeleton" aria-hidden="true">
                <div className="afp-session-skeleton-head">
                  <span className="afp-placeholder-line afp-sk-title" />
                  <span className="afp-placeholder-pill afp-sk-badge" />
                </div>
                <span className="afp-placeholder-line afp-sk-line" />
                <span className="afp-placeholder-line afp-sk-line-short" />
              </li>)}
            </ul> : !runsRegion.error ? <div className="afp-session-empty">
              <span className="afp-empty-icon" aria-hidden="true">{ui.IconFlatListOutlineRegular ? <ui.IconFlatListOutlineRegular size={18} /> : null}</span>
              <p>{t('noRunHistory')}</p>
            </div> : null}
          </>
        ) : (
          <gallery.SelectionContent
            photos={selected}
            onOpen={photo => { void store.openPhoto(photo) }}
            onAddFavorites={() => store.openAddFavorites()}
            canAddFavorites={canAdd}
          />
        )}
      </InspectorPane>

      {/* Diagnostics Modal */}
      <HeroModal
        open={diagnosticsOpen && Boolean(state.runId)}
        title={`${t('executionDetails')} · ${state.runId.slice(0, 8)}`}
        closeLabel={t('close')}
        onClose={() => setDiagnosticsOpen(false)}
        className="afp-diagnostics-modal">
        {state.runId ? <DiagnosticsPanel runId={state.runId} initiallyOpen standalone /> : null}
      </HeroModal>
    </div>
  }
}
