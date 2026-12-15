/** @jsxRuntime classic */
/** @jsx React.createElement */
/** @jsxFrag React.Fragment */
/** AFP collections view with HeroUI 2-col card grid, detail breadcrumb, and Hero action modals. */
import { createHeroModal } from './hero-modal.tsx'
import { createSelectField } from './select-field.tsx'
import { createInspectorPane, createInspectorWidthHook } from './inspector-pane.tsx'
import type { AfpGalleryComponents } from './gallery.tsx'
import { hasAfpCredentials, type AfpCollection, type AfpState, type AfpStore, type AfpText } from './contract.ts'

/** @param React Shared React runtime. @param ui Shared primitives. @param t Locale lookup. @param store Shared AFP store. @param gallery Shared gallery surfaces. @returns Collections page component. */
export function createCollectionsPage(
  React: typeof import('react'),
  ui: typeof import('@deepseek-ai/dsh-client-ui-primitives/client'),
  t: AfpText,
  store: AfpStore,
  gallery: AfpGalleryComponents,
) {
  const { Button, Input, StateDot, Tag, Tooltip } = ui
  const HeroModal = createHeroModal(React, ui)
  const SelectField = createSelectField(React, ui)
  const InspectorPane = createInspectorPane(React, ui)
  const useInspectorWidth = createInspectorWidthHook(React)

  function CollectionActionDialogs({ state }: { state: AfpState }) {
    const [transferMode, setTransferMode] = React.useState<'copy' | 'move'>('copy')
    const [targetCollectionId, setTargetCollectionId] = React.useState('')
    const action = state.collectionAction
    const photos = Object.values(state.selectedPhotos)
    const collections = state.regions.collections.data?.items ?? []
    const writable = collections.filter(item => item.name?.trim() && !item.readOnly)
    const sources = state.photoSources ?? {}
    const canMove = photos.length > 0 && photos.every(photo => {
      const ids = sources[photo.id] ?? []
      return ids.length > 0 && ids.every(id => collections.some(item => item.id === id && !item.readOnly))
    })
    const targets = writable.filter(item => transferMode === 'copy' || !photos.some(photo => (sources[photo.id] ?? []).includes(item.id)))

    React.useEffect(() => {
      if (action === 'transfer') {
        setTransferMode('copy')
        setTargetCollectionId('')
      }
    }, [action])

    const close = () => store.set({
      collectionAction: null,
      collectionActionResult: null,
      downloadError: '',
      downloadPlan: null,
      downloadQuoteChanged: false,
    })

    const transferDisabled = state.busy || !targetCollectionId || (transferMode === 'move' && !canMove)
    const countLabel = t('selectedPhotoCount').replace('{count}', String(photos.length))

    return <>
      <HeroModal
        open={action === 'remove'}
        onClose={close}
        closeDisabled={state.busy}
        title={t('removeFavoritesTitle')}
        description={countLabel}
        closeLabel={t('close')}
        icon={ui.IconTrashOutlineRegular ? <ui.IconTrashOutlineRegular size={20} /> : undefined}
        className="afp-operation-modal"
        footer={<div className="afp-dialog-footer">
          <Button variant="outline" onClick={close} disabled={state.busy}>{t('cancel')}</Button>
          {state.collectionActionResult
            ? <Button variant="primary" onClick={close}>{t('close')}</Button>
            : <Button variant="primary" disabled={state.busy} onClick={() => { void store.submitCollectionOperation('remove') }}>{state.busy ? t('working') : t('removeFromFavorites')}</Button>}
        </div>}>
        <div className="afp-stack">
          <p>{t('removeFavoritesWarning')}</p>
          {state.collectionActionResult ? <div className="afp-callout" role="status">
            <strong>{t('operationResult').replace('{count}', String(state.collectionActionResult.completed ?? 0))}</strong>
            <p>{t('partial')}: {state.collectionActionResult.partial ?? 0} · {t('failed')}: {state.collectionActionResult.failed ?? 0} · {t('pending')}: {state.collectionActionResult.pending ?? 0}</p>
          </div> : null}
          {state.downloadError ? <p className="afp-notice" role="alert">{t('collectionActionFailed')}</p> : null}
        </div>
      </HeroModal>
      <HeroModal
        open={action === 'transfer'}
        onClose={close}
        closeDisabled={state.busy}
        title={t('transferSelectionTitle')}
        description={countLabel}
        closeLabel={t('close')}
        icon={ui.IconFolderOpenOutlineRegular ? <ui.IconFolderOpenOutlineRegular size={20} /> : undefined}
        className="afp-operation-modal"
        footer={<div className="afp-dialog-footer">
          <Button variant="outline" onClick={close} disabled={state.busy}>{t('cancel')}</Button>
          {state.collectionActionResult
            ? <Button variant="primary" onClick={close}>{t('close')}</Button>
            : <Button variant="primary" disabled={transferDisabled} onClick={() => { void store.submitCollectionOperation(transferMode, targetCollectionId) }}>{state.busy ? t('working') : t('confirmTransfer')}</Button>}
        </div>}>
        <div className="afp-stack">
          <div className="afp-row">
            {(['copy', 'move'] as const).map(mode => <Button
              key={mode}
              variant={transferMode === mode ? 'primary' : 'outline'}
              size="sm"
              className="afp-pill-btn"
              disabled={(mode === 'move' && !canMove) || state.busy}
              onClick={() => { setTransferMode(mode); setTargetCollectionId('') }}>
              {t(mode)}
            </Button>)}
          </div>
          {transferMode === 'move' && !canMove ? <p className="afp-muted">{t('moveSourceRequired')}</p> : null}
          <div className="afp-field">
            <span>{t('targetCollection')}</span>
            <SelectField
              value={targetCollectionId}
              label={t('targetCollection')}
              disabled={!targets.length || state.busy}
              options={[{ value: '', label: t('chooseTarget'), disabled: true }, ...targets.map(item => ({ value: item.id, label: item.name ?? item.id }))]}
              onChange={setTargetCollectionId}
            />
          </div>
          {state.collectionActionResult ? <div className="afp-callout" role="status">
            <strong>{t('operationResult').replace('{count}', String(state.collectionActionResult.completed ?? 0))}</strong>
            <p>{t('partial')}: {state.collectionActionResult.partial ?? 0} · {t('failed')}: {state.collectionActionResult.failed ?? 0} · {t('pending')}: {state.collectionActionResult.pending ?? 0}</p>
          </div> : null}
          {state.downloadError ? <p className="afp-notice" role="alert">{t('collectionActionFailed')}</p> : null}
        </div>
      </HeroModal>
    </>
  }

  return function CollectionsPage({ state, onAccount }: { state: AfpState; onAccount: () => void; onTasks?: () => void }) {
    const list = state.regions.collections
    const accountMissing = state.account?.credentials !== undefined && !hasAfpCredentials(state.account)
    const page = state.regions.collection
    const collections = list.data?.items ?? []
    const namedCollections = collections.filter(item => item.name?.trim())
    const selectedCollection = page.data?.collection ?? namedCollections.find(item => item.id === state.collectionId)
    const [showTop, setShowTop] = React.useState(false)
    const scroller = React.useRef<HTMLDivElement>(null)
    const inspectorId = React.useId()
    const { width, setWidth, dragging, setDragging } = useInspectorWidth()

    const displayName = (item?: AfpCollection) => item?.name?.trim() || t('unnamedCollection')
    const filterTerm = state.collectionFilter.trim().toLowerCase()
    const filtered = namedCollections.filter(item => displayName(item).toLowerCase().includes(filterTerm))
    const writableFiltered = filtered.filter(item => !item.readOnly)
    const readOnlyFiltered = filtered.filter(item => item.readOnly)

    React.useEffect(() => {
      if (scroller.current) scroller.current.scrollTop = 0
      setShowTop(false)
    }, [state.collectionId])

    const selectedPhotos = Object.values(state.selectedPhotos)
    const allSelected = store.isCollectionFullySelected()
    const bulkLabel = state.collectionSelecting ? 'cancelSelectAll' : allSelected ? 'deselectCollection' : 'selectAllCollection'
    const sources = state.photoSources ?? {}
    const writable = namedCollections.filter(item => !item.readOnly)
    const readEnabled = Boolean(state.status?.features?.includes('read'))
    const writeEnabled = Boolean(state.status?.features?.includes('write'))
    const canRemove = writeEnabled && selectedPhotos.length > 0 && selectedPhotos.every(photo => {
      const ids = sources[photo.id] ?? []
      return ids.length > 0 && ids.every(id => collections.some(item => item.id === id && !item.readOnly))
    })
    const canTransfer = writeEnabled && writable.length > 0 && selectedPhotos.length > 0
    const canDownload = readEnabled && selectedPhotos.length > 0 && selectedPhotos.length <= 120

    const inspecting = state.tab === 'collections' ? state.detail : null
    const inspectorOpen = Boolean(inspecting || state.selectionOpen)

    const actionButton = (key: string, Icon: import('react').ComponentType<{ size?: number }> | undefined, enabled: boolean, value: 'download' | 'remove' | 'transfer') => {
      const btn = <Button
        variant="ghost"
        size="sm"
        className="afp-icon-btn"
        disabled={!enabled || state.collectionSelecting}
        aria-label={t(key)}
        onClick={() => store.set({ collectionAction: value })}>
        {Icon ? <Icon size={16} /> : null}
      </Button>
      const tip = t(key === 'downloadSelection' && selectedPhotos.length > 120 ? 'downloadSelectionLimit' : key)
      return Tooltip ? <Tooltip key={key} label={tip} side="bottom" portal>{btn}</Tooltip> : btn
    }

    const backToTop = () => {
      const target = scroller.current
      if (!target) return
      target.focus({ preventScroll: true })
      target.scrollTo({ top: 0, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' })
    }

    function RosterGroup({ title, items }: { title: string; items: AfpCollection[] }) {
      if (!items.length) return null
      return <section className="afp-roster-group">
        <div className="afp-roster-group-head">
          <h3>{title}</h3>
          <span className="afp-count">{items.length}</span>
        </div>
        <ul className="afp-roster-grid">
          {items.map(item => {
            const name = displayName(item)
            const privacy = t(item.readOnly ? (item.isPrivate ? 'readOnly' : 'sharedReadOnly') : 'private')
            const countText = item.count == null ? '' : t('photoCountShort').replace('{count}', String(item.count))
            return <li key={item.id} className="afp-roster-item">
              <button
                type="button"
                className="afp-roster-button"
                data-collection-id={item.id}
                onClick={() => { void store.openCollection(item.id) }}>
                <span className={`afp-roster-avatar${item.readOnly ? '' : ' is-writable'}`} aria-hidden="true">
                  {ui.IconFolderCloseRegular ? <ui.IconFolderCloseRegular size={20} /> : name.slice(0, 1).toUpperCase()}
                </span>
                <span className="afp-roster-main">
                  <span className="afp-roster-title">
                    <span className="afp-roster-name">{name}</span>
                    {item.readOnly ? <Tag tone="quiet">{privacy}</Tag> : null}
                  </span>
                  <span className="afp-roster-meta">
                    {[privacy, countText].filter(Boolean).join(' · ')}
                  </span>
                </span>
                <span className="afp-roster-chevron" aria-hidden="true">
                  {ui.IconChevronRightOutlineRegular ? <ui.IconChevronRightOutlineRegular size={16} /> : '›'}
                </span>
              </button>
            </li>
          })}
        </ul>
      </section>
    }

    if (!state.collectionId) {
      return <div className="afp-doc-view">
        <div className="afp-doc-page afp-roster-list">
          <header className="afp-topbar">
            <div className="afp-topbar-title">
              <h2>{t('tab_collections')}</h2>
              {namedCollections.length > 0 ? <span className="afp-count">{namedCollections.length}</span> : null}
            </div>
            <div className="afp-roster-controls">
              <Input
                className="afp-input afp-roster-search"
                value={state.collectionFilter}
                placeholder={t('filterCollections')}
                aria-label={t('filterCollections')}
                icon={ui.IconSearchOutlineRegular ? <ui.IconSearchOutlineRegular size={15} /> : undefined}
                onChange={event => store.set({ collectionFilter: event.target.value })}
              />
              <Button
                variant="ghost"
                size="sm"
                className="afp-pill-btn"
                disabled={list.loading}
                aria-label={t('reload')}
                onClick={() => { void store.loadCollections() }}>
                {list.loading ? <StateDot state="ongoing" size={14} /> : ui.IconRefreshOutlineRegular ? <ui.IconRefreshOutlineRegular size={14} /> : null}
                {t('reload')}
              </Button>
            </div>
          </header>

          {list.error && accountMissing && !list.data ? <div className="afp-empty">
            <span className="afp-empty-icon" aria-hidden="true">{ui.IconFolderCloseRegular ? <ui.IconFolderCloseRegular size={20} /> : null}</span>
            <p>{t('collectionsAccountRequired')}</p>
            <Button variant="outline" size="sm" className="afp-pill-btn" onClick={onAccount}>{t('openAccountSettings')}</Button>
          </div> : list.error ? <div role="alert" className="afp-notice afp-row">
            <span>{t('regionReadFailed')}</span>
            <Button variant="ghost" size="sm" className="afp-pill-btn" onClick={() => { void store.loadCollections() }}>{t('retry')}</Button>
          </div> : null}

          {list.loading && !list.data ? <div className="afp-empty" role="status" aria-label={t('loading')}>
            <StateDot state="ongoing" />
          </div> : null}

          {!list.loading && !list.error && list.data && !filtered.length ? <div className="afp-empty">
            <span className="afp-empty-icon" aria-hidden="true">{ui.IconFolderCloseRegular ? <ui.IconFolderCloseRegular size={20} /> : null}</span>
            <p>{t('noCollections')}</p>
          </div> : null}

          <RosterGroup title={t('writableCollections')} items={writableFiltered} />
          <RosterGroup title={t('readOnlyCollections')} items={readOnlyFiltered} />
        </div>
        <CollectionActionDialogs state={state} />
      </div>
    }

    return <div
      className="afp-split-page"
      data-inspector-open={inspectorOpen}
      data-dragging={dragging || undefined}
      style={{ '--afp-inspector': `${width}px` } as import('react').CSSProperties}>
      <div className="afp-tasks-stage">
        <div
          ref={scroller}
          className="afp-page afp-collection-detail-page"
          tabIndex={-1}
          onScroll={event => setShowTop(event.currentTarget.scrollTop > event.currentTarget.clientHeight / 2)}
          aria-busy={page.loading}>
          <header className="afp-topbar">
            <div className="afp-row afp-collection-crumb-row">
              <Button
                type="button"
                size="sm"
                variant="ghost"
                className="afp-detail-crumb"
                onClick={() => store.set({ collectionId: '', detail: null })}>
                {ui.IconChevronLeftOutlineRegular ? <ui.IconChevronLeftOutlineRegular size={16} /> : '‹'}
                {t('backToCollections')}
              </Button>
              <h2 className="afp-detail-title">{selectedCollection ? displayName(selectedCollection) : t('selectCollection')}</h2>
              {selectedCollection ? <Tag tone={selectedCollection.readOnly ? 'neutral' : 'info'}>{t(selectedCollection.readOnly ? (selectedCollection.isPrivate ? 'readOnly' : 'sharedReadOnly') : 'private')}</Tag> : null}
            </div>
            <div className="afp-topbar-actions" role="group" aria-label={t('selectionList')}>
              {namedCollections.length > 1 ? <div className="afp-collection-switcher">
                <SelectField
                  label={t('switchCollection')}
                  value={state.collectionId}
                  options={namedCollections.map(item => ({ value: item.id, label: displayName(item) }))}
                  onChange={id => { if (id && id !== state.collectionId) void store.openCollection(id) }}
                />
              </div> : null}
              <Button
                variant={allSelected ? 'outline' : 'ghost'}
                size="sm"
                className="afp-pill-btn"
                disabled={!readEnabled || !state.collectionId || page.loading || !page.data?.total || state.busy || Boolean(state.collectionAction)}
                aria-pressed={allSelected}
                aria-busy={state.collectionSelecting}
                onClick={() => { void store.toggleCollectionSelection() }}>
                {state.collectionSelecting ? <StateDot state="ongoing" size={14} /> : ui.IconCheckOutlineRegular ? <ui.IconCheckOutlineRegular size={14} /> : null}
                {t(bulkLabel)}
              </Button>
              <div className="afp-icon-group">
                {actionButton('downloadSelection', ui.IconDownloadOutlineRegular, canDownload, 'download')}
                {actionButton('removeSelection', ui.IconTrashOutlineRegular, canRemove, 'remove')}
                {actionButton('transferSelection', ui.IconFolderOpenOutlineRegular, canTransfer, 'transfer')}
              </div>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                className="afp-inspector-toggle"
                aria-controls={inspectorId}
                aria-expanded={inspectorOpen}
                onClick={() => {
                  if (inspectorOpen) {
                    if (inspecting) store.closePhoto()
                    store.set({ selectionOpen: false })
                  } else {
                    store.set({ selectionOpen: true })
                  }
                }}>
                {ui.IconPanelLeftOutlineRegular ? <ui.IconPanelLeftOutlineRegular size={14} className="afp-panel-icon" /> : null}
                {t('selectionList')}
                {selectedPhotos.length > 0 ? <span className="afp-count">{selectedPhotos.length}</span> : null}
              </Button>
            </div>
          </header>

          {page.data ? <section className="afp-run-strip" aria-label={displayName(selectedCollection)}>
            <div className="afp-run-summary">
              <div className="afp-run-meta">
                <StateDot state={page.loading ? 'ongoing' : 'done'} />
                <span className="afp-run-status">{t('photoCount')}: {page.data.total}</span>
                <span className="afp-run-sep" aria-hidden="true">·</span>
                <span>{t('showingPhotos')} {page.data.items.length}</span>
              </div>
              {selectedPhotos.length > 0 ? <div className="afp-run-bar-controls">
                <div className="afp-row afp-selection-bar">
                  <small role="status">{t('selectedPhotoCount').replace('{count}', String(selectedPhotos.length))}</small>
                  <Button size="sm" variant="ghost" disabled={state.busy} onClick={() => store.clearSelection()}>{t('clearSelection')}</Button>
                  <Button size="sm" variant="primary" disabled={!canDownload || state.collectionSelecting} onClick={() => store.set({ collectionAction: 'download' })}>{t('downloadSelection')}</Button>
                </div>
              </div> : null}
            </div>
          </section> : null}

          {state.collectionSelectionError ? <div className="afp-notice afp-row" role="alert">
            <span>{t('selectAllFailed')}</span>
            <Button variant="ghost" size="sm" className="afp-pill-btn" onClick={() => { void store.toggleCollectionSelection() }}>{t('retry')}</Button>
          </div> : null}

          {page.error ? <div className="afp-notice afp-row" role="alert">
            <span>{t(page.loadMode === 'more' ? 'loadMoreFailed' : 'regionReadFailed')}</span>
            <Button variant="ghost" size="sm" className="afp-pill-btn" onClick={() => {
              if (state.collectionId) void (page.loadMode === 'more' ? store.loadMoreCollection() : store.openCollection(state.collectionId))
            }}>{t('retry')}</Button>
          </div> : null}

          {page.loading && !page.data ? <ul className="afp-results-grid" aria-hidden="true">
            {Array.from({ length: 6 }, (_, index) => <gallery.PhotoSkeleton key={index} />)}
          </ul> : null}

          {page.data ? <section className="afp-stack afp-results" aria-label={displayName(selectedCollection)}>
            <gallery.PhotoGrid
              items={page.data.items}
              selectedPhotos={state.selectedPhotos}
              {...(inspecting?.id !== undefined ? { inspectedId: inspecting.id } : {})}
              onInspect={photo => { void store.openPhoto(photo) }}
              sourceCollectionId={state.collectionId}
              loading={page.loading && page.loadMode === 'more'}
            />
            {page.data.hasMore && !page.error ? <div className="afp-load-row">
              <Button variant="outline" disabled={page.loading} onClick={() => { void store.loadMoreCollection() }}>
                {page.loading ? <StateDot state="ongoing" size={14} /> : null}
                {t('loadMore')}
              </Button>
            </div> : null}
          </section> : null}
        </div>

        {showTop ? <Button variant="outline" size="sm" className="afp-back-top" onClick={backToTop} aria-label={t('backToTop')}>
          <svg width={16} height={16} viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <path d="m6 12 6-6 6 6M12 6v13" stroke="currentColor" strokeWidth={1.5} strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </Button> : null}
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
          : { title: `${t('selectionList')} (${selectedPhotos.length})` })}
        onClose={() => { store.closePhoto(); store.set({ selectionOpen: false }) }}
        t={t}>
        {inspecting
          ? <gallery.DetailContent
            photo={inspecting}
            loading={state.regions.detail.loading}
            error={state.regions.detail.error}
            sourceCollectionId={state.collectionId}
          />
          : <gallery.SelectionContent
            photos={selectedPhotos}
            onOpen={photo => { void store.openPhoto(photo) }}
          />}
      </InspectorPane>

      <CollectionActionDialogs state={state} />
    </div>
  }
}
