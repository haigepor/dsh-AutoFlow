/** @jsxRuntime classic */
/** @jsx React.createElement */
/** @jsxFrag React.Fragment */
/** AFP photo search view aligned 1:1 with Visual Curator's sourcing search page. */
import * as ReactDom from 'react-dom'
import { createAfpSearchInput } from './afp-search-input.js'
import { createSelectField } from './select-field.tsx'
import { createInspectorPane, createInspectorWidthHook } from './inspector-pane.tsx'
import type { AfpGalleryComponents } from './gallery.tsx'
import type { AfpState, AfpStore, AfpText } from './contract.ts'

const LANGUAGES = ['en', 'fr', 'es', 'ar', 'de', 'pt'] as const

/** @param React Shared React runtime. @param ui Shared primitives. @param t Locale lookup. @param store Shared AFP store. @param gallery Shared gallery surfaces. @returns Photo search page component. */
export function createSearchPage(
  React: typeof import('react'),
  ui: typeof import('@deepseek-ai/dsh-client-ui-primitives/client'),
  t: AfpText,
  store: AfpStore,
  gallery: AfpGalleryComponents,
) {
  const { Button, Menu, StateDot, Tag, Tooltip } = ui
  const SelectField = createSelectField(React, ui)
  const InspectorPane = createInspectorPane(React, ui)
  const useInspectorWidth = createInspectorWidthHook(React)
  const SearchInput = createAfpSearchInput(React, { ...ui, createPortal: ReactDom.createPortal }, ui, t) as import('react').ComponentType<{
    value: string
    enabled: boolean
    onChange: (value: string) => void
  }>

  return function SearchPage({ state, onOpenAccount }: { state: AfpState; onOpenAccount: () => void }) {
    const region = state.regions.search
    const data = region.data
    const loadingMore = region.loading && region.loadMode === 'more'
    const searching = region.loading && !loadingMore
    const credentials = state.account?.credentials
    const accountMissing = Boolean(
      credentials && !credentials.accessTokenRef?.configured
      && !(credentials.usernameRef?.configured && credentials.passwordRef?.configured),
    )
    const selected = Object.values(state.selectedPhotos)
    const count = selected.length
    const readEnabled = Boolean(state.status?.features?.includes('read'))
    const writeEnabled = Boolean(state.status?.features?.includes('write'))
    const canAdd = count > 0 && count <= 120 && !state.busy && !state.collectionSelecting && readEnabled && writeEnabled
    const inspectorId = React.useId()
    const [batchMenuOpen, setBatchMenuOpen] = React.useState(false)
    const { width, setWidth, dragging, setDragging } = useInspectorWidth()

    const inspecting = state.tab === 'search' ? state.detail : null
    const inspectorOpen = Boolean(inspecting || state.selectionOpen)

    const toggleInspector = () => {
      if (inspectorOpen) {
        if (inspecting) store.closePhoto()
        store.set({ selectionOpen: false })
      } else {
        store.set({ selectionOpen: true })
      }
    }

    const selectAllLoaded = () => {
      for (const item of data?.items ?? []) store.selectPhoto(item)
    }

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

    return <div
      className="afp-split-page"
      data-inspector-open={inspectorOpen}
      data-dragging={dragging || undefined}
      style={{ '--afp-inspector': `${width}px` } as import('react').CSSProperties}>
      <div className="afp-page afp-search-page" aria-busy={region.loading}>
        <header className="afp-topbar">
          <div className="afp-heading"><h2>{t('tab_search')}</h2></div>
          <div className="afp-topbar-actions">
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
              {t('selectionList')}
              {count > 0 ? <span className="afp-count">{count}</span> : null}
            </Button>
          </div>
        </header>

        <form className="afp-command" onSubmit={event => { event.preventDefault(); void store.searchPhotos() }}>
          <div className="afp-command-input-row">
            <SearchInput value={state.queryDraft} enabled={state.tab === 'search'} onChange={queryDraft => store.set({ queryDraft })} />
            <Button
              className="afp-command-submit"
              variant="primary"
              type="submit"
              aria-busy={searching}
              disabled={!state.queryDraft.trim() || searching || !readEnabled}>
              {searching ? <StateDot state="ongoing" size={14} /> : ui.IconSearchOutlineRegular ? <ui.IconSearchOutlineRegular size={16} /> : null}
              {t('search')}
            </Button>
          </div>
          <div className="afp-command-head">
            <div className="afp-command-options">
              <div className="afp-option-picker">
                <span className="afp-option-label">{t('searchLanguage')}</span>
                <SelectField
                  label={t('searchLanguage')}
                  value={state.language}
                  options={[{ value: '', label: t('deploymentDefault') }, ...LANGUAGES.map(language => ({ value: language, label: t(`language_${language}`) }))]}
                  onChange={language => store.set({ language })}
                />
              </div>
              {data ? <span className="afp-command-summary">{t('showingPhotos')} {data.items.length}</span> : null}
            </div>
          </div>
        </form>

        {data ? <section className="afp-run-strip" aria-label={t('resultsHeading')}>
          <div className="afp-run-summary">
            <div className="afp-run-meta">
              <StateDot state={searching || loadingMore ? 'ongoing' : 'done'} />
              <span className="afp-run-status">{t('showingPhotos')} {data.items.length}</span>
              {state.queryDraft.trim() ? <>
                <span className="afp-run-sep" aria-hidden="true">·</span>
                <span className="afp-run-skill" title={state.queryDraft.trim()}>{state.queryDraft.trim()}</span>
              </> : null}
              {state.language ? <Tag tone="neutral">{t(`language_${state.language}`)}</Tag> : null}
            </div>
            <div className="afp-run-bar-controls">
              {count > 0 ? <div className="afp-row afp-selection-bar">
                <small role="status">{t('selectedPhotoCount').replace('{count}', String(count))}</small>
                <Button size="sm" variant="ghost" disabled={state.busy} onClick={() => store.clearSelection()}>{t('clearSelection')}</Button>
                <Button size="sm" variant="primary" disabled={!canAdd} onClick={() => store.openAddFavorites()}>{t('addFavorites')}</Button>
              </div> : null}
              {Menu ? <Menu
                portal
                align="end"
                compact
                autoFocus
                open={batchMenuOpen}
                onClose={() => setBatchMenuOpen(false)}
                items={[
                  { id: 'select-loaded', label: t('selectAllLoaded'), disabled: !data.items.length || state.busy },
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

        {region.error && region.loadMode !== 'more' ? <div className="afp-notice afp-row" role="alert">
          <span>{t('regionReadFailed')}</span>
          <Button variant="ghost" size="sm" onClick={() => { void store.searchPhotos() }}>{t('retry')}</Button>
        </div> : null}

        {!data && region.loading ? <ul className="afp-results-grid" aria-hidden="true">
          {Array.from({ length: 6 }, (_, index) => <gallery.PhotoSkeleton key={index} />)}
        </ul> : null}

        {!data && !region.loading && !region.error ? <div className="afp-empty">
          <span className="afp-empty-icon" aria-hidden="true">{ui.IconSearchOutlineRegular ? <ui.IconSearchOutlineRegular size={20} /> : null}</span>
          <p>{t(accountMissing ? 'accountRequired' : 'searchPrompt')}</p>
          {accountMissing || !readEnabled ? <Button variant="outline" size="sm" onClick={onOpenAccount}>{t('openAccountSettings')}</Button> : null}
        </div> : null}

        {data ? <section className="afp-stack afp-results" aria-label={t('resultsHeading')}>
          <div className="afp-gallery-bar">
            <h3>{t('resultsHeading')} <span className="afp-count">{data.items.length}</span></h3>
          </div>
          <gallery.PhotoGrid
            items={data.items}
            selectedPhotos={state.selectedPhotos}
            {...(inspecting?.id !== undefined ? { inspectedId: inspecting.id } : {})}
            onInspect={photo => { void store.openPhoto(photo) }}
            loading={loadingMore}
          />
          {region.error && region.loadMode === 'more' ? <div className="afp-notice afp-row" role="alert">
            <span>{t('loadMoreFailed')}</span>
            <Button variant="ghost" size="sm" onClick={() => { void store.searchPhotos({ more: true }) }}>{t('retry')}</Button>
          </div> : null}
          {data.hasMore && !region.error ? <div className="afp-load-row">
            <Button
              variant="outline"
              disabled={region.loading}
              aria-busy={region.loading}
              onClick={() => { void store.searchPhotos({ more: true }) }}>
              {region.loading ? <StateDot state="ongoing" size={14} /> : null}
              {t('loadMore')}
            </Button>
          </div> : null}
          {loadingMore ? <span className="afp-sr-only" role="status">{t('loading')}</span> : null}
          {data.paginationStopped ? <p className="afp-pagination-note" role="status">{t('paginationPaused')}</p> : null}
        </section> : null}
      </div>

      <InspectorPane
        id={inspectorId}
        open={inspectorOpen}
        width={width}
        dragging={dragging}
        onWidthChange={setWidth}
        onDraggingChange={setDragging}
        {...(inspecting
          ? { ariaLabel: t('photoDetails'), backLabel: t('backToSelection'), onBack: () => { store.closePhoto(); store.set({ selectionOpen: true }) } }
          : { title: `${t('selectionList')} (${count})` })}
        onClose={() => { store.closePhoto(); store.set({ selectionOpen: false }) }}
        t={t}>
        {inspecting
          ? <gallery.DetailContent photo={inspecting} loading={state.regions.detail.loading} error={state.regions.detail.error} />
          : <gallery.SelectionContent
            photos={selected}
            onOpen={photo => { void store.openPhoto(photo) }}
            onAddFavorites={() => store.openAddFavorites()}
            canAddFavorites={canAdd}
          />}
      </InspectorPane>
    </div>
  }
}
