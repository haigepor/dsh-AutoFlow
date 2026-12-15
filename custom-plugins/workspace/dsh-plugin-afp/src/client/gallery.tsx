/** @jsxRuntime classic */
/** @jsx React.createElement */
/** @jsxFrag React.Fragment */
/** HeroUI gallery cards, Hero review modal, detail inspector and selection inspector. */
import { createAfpGallery } from './afp-workbench-gallery.js'
import { createAfpCardMotion, type AfpCardMotion } from './afp-card-motion.ts'
import { photoDisplayTitle } from './afp-photo-labels.js'
import { createHeroModal } from './hero-modal.tsx'
import type { AfpPhoto, AfpStore, AfpText } from './contract.ts'

export interface AfpGalleryComponents {
  ImagePreview: import('react').ComponentType<{ photo: AfpPhoto; large?: boolean; retry?: boolean; open?: () => void; openLabel?: string }>
  PreviewModal: import('react').ComponentType<{ photo: AfpPhoto | null; items?: AfpPhoto[]; onChange?: (photo: AfpPhoto) => void; onClose: () => void }>
  PhotoSkeleton: import('react').ComponentType<{ imageOnly?: boolean; deck?: boolean; active?: boolean }>
  PhotoGrid: import('react').ComponentType<{
    items?: AfpPhoto[]
    selectedPhotos?: Record<string, AfpPhoto>
    inspectedId?: string
    report?: boolean
    portrait?: boolean
    dealing?: boolean
    motionRunId?: string
    motionContext?: string
    motionActive?: boolean
    onReview?: (photo: AfpPhoto) => void
    onInspect?: (photo: AfpPhoto) => void
    sourceCollectionId?: string
    loading?: boolean
  }>
  ReportGallery: import('react').ComponentType<{
    items: AfpPhoto[]
    selectedPhotos: Record<string, AfpPhoto>
    inspectedId?: string
    portrait?: boolean
    dealing?: boolean
    motionRunId?: string
    motionContext?: string
    motionActive?: boolean
    onInspect?: (photo: AfpPhoto) => void
  }>
  ReviewModal: import('react').ComponentType<{
    photo: AfpPhoto | null
    items: AfpPhoto[]
    onChange: (photo: AfpPhoto) => void
    onClose: () => void
    onInspect?: (photo: AfpPhoto) => void
  }>
  DetailContent: import('react').ComponentType<{
    photo: AfpPhoto
    report?: boolean
    loading?: boolean
    error?: string
    sourceCollectionId?: string
  }>
  SelectionContent: import('react').ComponentType<{
    photos: AfpPhoto[]
    onOpen: (photo: AfpPhoto) => void
    onAddFavorites?: () => void
    canAddFavorites?: boolean
  }>
}

/** @param React Shared React runtime. @param ui Shared primitives. @param t Locale lookup. @param store Shared AFP store. @returns Workbench gallery surfaces. */
export function createWorkbenchGallery(
  React: typeof import('react'),
  ui: typeof import('@deepseek-ai/dsh-client-ui-primitives/client'),
  t: AfpText,
  store: AfpStore,
): AfpGalleryComponents {
  const { Button, DisclosureRow, Menu, Tag, Tooltip } = ui
  const HeroModal = createHeroModal(React, ui)
  const base = createAfpGallery(React, ui, ui, t, store)
  const ImagePreview = base.ImagePreview as AfpGalleryComponents['ImagePreview']
  const PreviewModal = base.PreviewModal as AfpGalleryComponents['PreviewModal']

  const decisionLabel = (decision: string) => t(decision === 'kept' || decision === 'rejected' ? `filter_${decision}` : decision)

  function PhotoSkeleton({ imageOnly = false, deck = false, active = true }: { imageOnly?: boolean; deck?: boolean; active?: boolean }) {
    const DeckSkeleton = ui.ImageGenerationSkeleton
    return <li
      className={`afp-card-placeholder${imageOnly ? ' is-image-only' : ''}`}
      data-afp-deck={deck ? 'true' : undefined}
      data-searching={deck ? 'true' : undefined}
      data-active={active || undefined}
      aria-hidden={deck ? undefined : 'true'}
      role={deck ? 'status' : undefined}
      aria-label={deck ? t('pendingReview') : undefined}>
      <div className={`afp-placeholder-media${deck ? ' afp-deck-media' : ''}`}>
        {DeckSkeleton ? <DeckSkeleton active={active} /> : null}
      </div>
      {!imageOnly ? <>
        <div className="afp-placeholder-body" aria-hidden="true">
          <span className="afp-placeholder-line afp-placeholder-title" />
          <div className="afp-placeholder-meta"><span className="afp-placeholder-pill" /><span className="afp-placeholder-note" /></div>
        </div>
        <div className="afp-placeholder-footer" aria-hidden="true">
          <span className="afp-placeholder-action" />
          <span className="afp-placeholder-dot" />
        </div>
      </> : null}
    </li>
  }

  function CardActionsMenu({
    title,
    selected,
    canSelect,
    report,
    onInspect,
    onToggleSelect,
    onReview,
    onPreview,
  }: {
    title: string
    selected: boolean
    canSelect: boolean
    report: boolean
    onInspect: () => void
    onToggleSelect: () => void
    onReview?: () => void
    onPreview?: () => void
  }) {
    const [open, setOpen] = React.useState(false)
    if (!Menu) return null
    const items = [
      { id: 'inspect', label: t('photoDetails') },
      ...(report && onReview ? [{ id: 'review', label: t('reviewPhoto') }] : []),
      ...(!report && onPreview ? [{ id: 'preview', label: t('openPhoto') }] : []),
      { id: 'select', label: t(selected ? 'removeFromSelection' : 'selectPhoto'), disabled: !canSelect },
    ]
    const label = t('cardActions').replace('{name}', title)
    return <Menu
      portal
      align="end"
      compact
      autoFocus
      open={open}
      onClose={() => setOpen(false)}
      items={items}
      onSelect={action => {
        setOpen(false)
        if (action === 'inspect') onInspect()
        else if (action === 'review') onReview?.()
        else if (action === 'preview') onPreview?.()
        else if (action === 'select') onToggleSelect()
      }}
      anchor={<Button
        type="button"
        size="sm"
        variant="ghost"
        className="afp-card-menu"
        aria-label={label}
        title={label}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen(current => !current)}>
        {ui.IconEllipsisOutlineRegular ? <ui.IconEllipsisOutlineRegular size={14} /> : '⋯'}
      </Button>}
    />
  }

  function PhotoGrid({
    items = [],
    selectedPhotos = {},
    inspectedId,
    report = false,
    portrait = false,
    dealing = false,
    motionRunId,
    motionContext = 'grid',
    motionActive = true,
    onReview,
    onInspect,
    sourceCollectionId,
    loading = false,
  }: {
    items?: AfpPhoto[]
    selectedPhotos?: Record<string, AfpPhoto>
    inspectedId?: string
    report?: boolean
    portrait?: boolean
    dealing?: boolean
    motionRunId?: string
    motionContext?: string
    motionActive?: boolean
    onReview?: (photo: AfpPhoto) => void
    onInspect?: (photo: AfpPhoto) => void
    sourceCollectionId?: string
    loading?: boolean
  }) {
    const [previewPhoto, setPreviewPhoto] = React.useState<AfpPhoto | null>(null)
    const gridRef = React.useRef<HTMLUListElement | null>(null)
    const cardMotion = React.useRef<AfpCardMotion | null>(null)

    React.useLayoutEffect(() => {
      const grid = gridRef.current
      if (!grid) {
        cardMotion.current?.dispose()
        cardMotion.current = null
        return
      }
      if (!cardMotion.current) cardMotion.current = createAfpCardMotion(grid)
      cardMotion.current.update({ runId: motionRunId, context: motionContext, active: motionActive })
    }, [items, dealing, motionRunId, motionContext, motionActive])

    React.useEffect(() => () => {
      cardMotion.current?.dispose()
      cardMotion.current = null
    }, [])

    if (!items.length && !loading && !dealing) {
      return <div className="afp-empty" role="status">
        <span className="afp-empty-icon" aria-hidden="true">{ui.IconSearchOutlineRegular ? <ui.IconSearchOutlineRegular size={20} /> : null}</span>
        <p>{t(report ? 'noReportItems' : 'noPhotos')}</p>
      </div>
    }

    const inspect = (photo: AfpPhoto) => {
      if (onInspect) onInspect(photo)
      else void store.openPhoto(photo)
    }

    const deckPlaceholders = dealing
      ? (items.length ? ['live'] : ['initial-a', 'initial-b', 'initial-c', 'initial-d', 'initial-e', 'initial-f'])
      : []

    return <>
      <ul ref={gridRef} className={`afp-results-grid${portrait ? ' is-portrait' : ''}`}>
        {deckPlaceholders.map((slot, index) => <PhotoSkeleton key={`deck-${slot}`} deck={index === 0} active={motionActive} />)}
        {items.map(item => {
          const selected = Boolean(selectedPhotos[item.id])
          const inspected = inspectedId === item.id
          const decision = report ? (item.requestFailed ? 'requestFailed' : item.keep === true ? 'kept' : item.keep === false ? 'rejected' : 'pendingReview') : ''
          const decisionTone = decision === 'kept' ? 'success' : decision === 'requestFailed' ? 'danger' : decision === 'pendingReview' ? 'info' : 'neutral'
          const title = photoDisplayTitle(item, t('photoDetails'))
          const canSelect = selected || !report || (item.keep === true && item.requestFailed !== true)
          const selectLabel = `${t(selected ? 'removeFromSelection' : 'selectPhoto')} ${title}`
          const toggleSelect = () => {
            if (!canSelect) return
            if (report) {
              if (selected) store.removePhoto(item.id)
              else store.selectPhoto(item)
            } else {
              store.togglePhoto(item, sourceCollectionId)
            }
          }
          const confidence = report && item.confidence != null
            ? <span className="afp-card-confidence" tabIndex={0} aria-label={`${t('modelConfidence')}: ${item.confidence}`}>{item.confidence}</span>
            : null

          return <li
            key={report ? `${item.category ?? ''}:${item.id}` : item.id}
            className="afp-candidate"
            data-candidate-id={item.id}
            data-inspected={inspected || undefined}
            data-selected={selected || undefined}
            onContextMenu={event => {
              event.preventDefault()
              if (report) inspect(item)
              else toggleSelect()
            }}>
            <div className="afp-card-flight">
              <div className="afp-card-front">
                {canSelect ? <button
                  type="button"
                  className="afp-card-select-btn"
                  aria-pressed={selected}
                  aria-label={selectLabel}
                  title={selectLabel}
                  data-selected={selected || undefined}
                  onClick={event => { event.stopPropagation(); toggleSelect() }}>
                  {ui.IconCheckOutlineRegular ? <ui.IconCheckOutlineRegular size={15} aria-hidden="true" /> : null}
                </button> : null}
                <div
                  className="afp-card-media"
                  onClick={() => (report ? onReview?.(item) : inspect(item))}
                  role="button"
                  tabIndex={0}
                  aria-label={`${t(report ? 'reviewPhoto' : 'openPhoto')} ${title}`}
                  onKeyDown={event => {
                    if (event.target === event.currentTarget && ['Enter', ' '].includes(event.key)) {
                      event.preventDefault()
                      if (report) onReview?.(item)
                      else inspect(item)
                    }
                  }}>
                  <ImagePreview
                    photo={item}
                    retry
                    {...(report ? { open: () => onReview?.(item), openLabel: t('reviewPhoto') } : { openLabel: t('openPhoto') })}
                  />
                  {confidence && Tooltip ? <Tooltip label={`${t('modelConfidence')}: ${item.confidence}`} side="top" portal>{confidence}</Tooltip> : confidence}
                </div>
                <button
                  type="button"
                  className="afp-card-open"
                  aria-pressed={inspected}
                  aria-label={`${t(report ? 'reviewPhoto' : 'openPhoto')} ${title}`}
                  onClick={() => (report ? onReview?.(item) : inspect(item))}>
                  <span className="afp-card-name" title={title}>{title}</span>
                </button>
                <div className="afp-card-meta">
                  {report && decision ? <Tag tone={decisionTone}>{decisionLabel(decision)}</Tag> : null}
                  {item.moviePosterMetadata?.posterLanguage && item.moviePosterMetadata.posterLanguage !== 'unknown'
                    ? <Tag tone="neutral">{t(`posterLang_${item.moviePosterMetadata.posterLanguage}`)}</Tag> : null}
                  {selected ? <Tag tone="info">{t('selected')}</Tag> : null}
                  <span className="afp-card-source">
                    {[
                      item.moviePosterMetadata?.releaseYear ? String(item.moviePosterMetadata.releaseYear) : '',
                      (item.provider ?? 'AFP').replace(/^afpprovider:/i, ''),
                      report && item.category ? t(item.category) : '',
                    ].filter(Boolean).join(' · ')}
                  </span>
                </div>
                {report && item.reason ? <p className="afp-card-reason">{item.reason}</p> : null}
                <footer className="afp-card-footer">
                  {report ? <Button size="sm" variant="ghost" onClick={() => inspect(item)}>{t('photoDetails')}</Button>
                    : <Button
                      size="sm"
                      variant="ghost"
                      aria-pressed={selected}
                      onClick={toggleSelect}>
                      {t(selected ? 'removeFromSelection' : 'selectPhoto')}
                    </Button>}
                  <CardActionsMenu
                    title={title}
                    selected={selected}
                    canSelect={canSelect}
                    report={report}
                    onInspect={() => inspect(item)}
                    onToggleSelect={toggleSelect}
                    {...(onReview ? { onReview: () => onReview(item) } : {})}
                    onPreview={() => setPreviewPhoto(item)}
                  />
                </footer>
              </div>
              <div className="afp-card-back" aria-hidden="true" />
              <div className="afp-card-sheen" aria-hidden="true" />
            </div>
          </li>
        })}
        {loading && !dealing ? Array.from({ length: 6 }, (_, index) => <PhotoSkeleton key={`loading-${index}`} />) : null}
      </ul>
      {!report && previewPhoto ? <PreviewModal photo={previewPhoto} items={items} onChange={setPreviewPhoto} onClose={() => setPreviewPhoto(null)} /> : null}
    </>
  }

  function ReviewModal({
    photo,
    items,
    onChange,
    onClose,
    onInspect,
  }: {
    photo: AfpPhoto | null
    items: AfpPhoto[]
    onChange: (photo: AfpPhoto) => void
    onClose: () => void
    onInspect?: (photo: AfpPhoto) => void
  }) {
    const state = React.useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot)
    const index = items.findIndex(item => item.id === photo?.id && item.category === photo?.category)
    const move = (delta: number) => {
      const next = items[index + delta]
      if (next) onChange(next)
    }
    const openDetails = () => {
      if (!photo) return
      onClose()
      if (onInspect) onInspect(photo)
      else void store.openPhoto(photo)
    }
    const decision = photo?.requestFailed ? 'requestFailed' : photo?.keep === true ? 'kept' : photo?.keep === false ? 'rejected' : 'notReviewed'
    const selected = Boolean(photo && state.selectedPhotos[photo.id])
    const canSelect = selected || Boolean(photo?.keep === true && !photo.requestFailed)
    const photoTitle = photo ? photoDisplayTitle(photo, t('reviewPhoto')) : t('reviewPhoto')
    const subtitle = photo
      ? [(photo.provider ?? 'AFP').replace(/^afpprovider:/i, ''), photo.category ? t(photo.category) : '', photo.guid ?? photo.id].filter(Boolean).join(' · ')
      : undefined

    return <HeroModal
      open={Boolean(photo)}
      onClose={onClose}
      title={photoTitle}
      {...(subtitle ? { description: subtitle } : {})}
      closeLabel={t('close')}
      icon={ui.IconEyeOutlineRegular ? <ui.IconEyeOutlineRegular size={20} /> : undefined}
      badge={photo && Tag ? <Tag tone={decision === 'kept' ? 'success' : decision === 'requestFailed' ? 'warning' : 'neutral'}>{decisionLabel(decision)}</Tag> : undefined}
      className="afp-review-modal"
      onKeyDownCapture={event => {
        if (!photo) return
        const target = event.target as HTMLElement | null
        if (event.altKey || event.ctrlKey || event.metaKey || target?.closest?.('input, textarea, [contenteditable="true"]')) return
        if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
          event.preventDefault()
          event.stopPropagation()
          move(event.key === 'ArrowLeft' ? -1 : 1)
        }
      }}
      footer={photo ? <div className="afp-review-footer">
        <div className="afp-row">
          <Button variant="outline" size="sm" disabled={index <= 0} onClick={() => move(-1)}>{t('reviewPrevious')}</Button>
          <span className="afp-review-position" role="status" aria-live="polite">{index + 1} / {items.length}</span>
          <Button variant="outline" size="sm" disabled={index >= items.length - 1} onClick={() => move(1)}>{t('reviewNext')}</Button>
        </div>
        <div className="afp-row">
          <Button variant="ghost" size="sm" onClick={openDetails}>{t('photoDetails')}</Button>
          <Button
            variant={selected ? 'outline' : 'primary'}
            size="sm"
            disabled={!canSelect}
            aria-pressed={selected}
            onClick={() => (selected ? store.removePhoto(photo.id) : store.selectPhoto(photo))}>
            {t(selected ? 'removeFromSelection' : 'selectPhoto')}
          </Button>
        </div>
      </div> : undefined}>
      {photo ? <div className="afp-review-layout">
        <div className="afp-review-stage" onContextMenu={event => { event.preventDefault(); openDetails() }}>
          <ImagePreview key={photo.id} photo={photo} large retry />
          {index > 0 ? <Button
            type="button"
            variant="ghost"
            size="sm"
            className="afp-review-nav afp-review-prev"
            aria-label={t('reviewPrevious')}
            onClick={() => move(-1)}>
            {ui.IconChevronLeftOutlineRegular ? <ui.IconChevronLeftOutlineRegular size={16} /> : '‹'}
          </Button> : null}
          {index < items.length - 1 ? <Button
            type="button"
            variant="ghost"
            size="sm"
            className="afp-review-nav afp-review-next"
            aria-label={t('reviewNext')}
            onClick={() => move(1)}>
            {ui.IconChevronRightOutlineRegular ? <ui.IconChevronRightOutlineRegular size={16} /> : '›'}
          </Button> : null}
        </div>
        <aside className="afp-review-aside">
          <header>
            <h3>{photoDisplayTitle(photo, t('photoDetails'))}</h3>
            <Tag tone={decision === 'kept' ? 'success' : decision === 'requestFailed' ? 'warning' : 'neutral'}>{decisionLabel(decision)}</Tag>
          </header>
          <dl>
            {photo.category ? <div><dt>{t('categoryFilter')}</dt><dd>{t(photo.category)}</dd></div> : null}
            <div><dt>{t('provider')}</dt><dd>{(photo.provider ?? 'AFP').replace(/^afpprovider:/i, '')}</dd></div>
            {photo.confidence != null ? <div><dt>{t('modelConfidence')}</dt><dd>{photo.confidence}</dd></div> : null}
            {photo.reason ? <div><dt>{t('decisionFilter')}</dt><dd>{photo.reason}</dd></div> : null}
            {photo.caption ? <div><dt>{t('photoDetails')}</dt><dd>{photo.caption}</dd></div> : null}
          </dl>
        </aside>
      </div> : null}
    </HeroModal>
  }

  function ReportGallery({
    items,
    selectedPhotos,
    inspectedId,
    portrait = false,
    dealing = false,
    motionRunId,
    motionContext,
    motionActive,
    onInspect,
  }: {
    items: AfpPhoto[]
    selectedPhotos: Record<string, AfpPhoto>
    inspectedId?: string
    portrait?: boolean
    dealing?: boolean
    motionRunId?: string
    motionContext?: string
    motionActive?: boolean
    onInspect?: (photo: AfpPhoto) => void
  }) {
    const [reviewId, setReviewId] = React.useState<string | null>(null)
    const keyOf = (item: AfpPhoto) => `${item.category ?? ''}:${item.id}`
    const photo = items.find(item => keyOf(item) === reviewId) ?? null
    React.useEffect(() => { if (reviewId && !photo) setReviewId(null) }, [reviewId, photo])
    return <>
      <PhotoGrid
        items={items}
        selectedPhotos={selectedPhotos}
        {...(inspectedId !== undefined ? { inspectedId } : {})}
        report
        portrait={portrait}
        dealing={dealing}
        {...(motionRunId !== undefined ? { motionRunId } : {})}
        {...(motionContext !== undefined ? { motionContext } : {})}
        {...(motionActive !== undefined ? { motionActive } : {})}
        onReview={item => setReviewId(keyOf(item))}
        {...(onInspect ? { onInspect } : {})}
      />
      <ReviewModal
        photo={photo}
        items={items}
        onChange={item => setReviewId(keyOf(item))}
        onClose={() => setReviewId(null)}
        {...(onInspect ? { onInspect } : {})}
      />
    </>
  }

  function DetailContent({
    photo,
    report = false,
    loading = false,
    error = '',
    sourceCollectionId,
  }: {
    photo: AfpPhoto
    report?: boolean
    loading?: boolean
    error?: string
    sourceCollectionId?: string
  }) {
    const [previewOpen, setPreviewOpen] = React.useState(false)
    const [idsOpen, setIdsOpen] = React.useState(false)
    const state = React.useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot)
    const isSelected = Boolean(state.selectedPhotos[photo.id])
    const canSelect = isSelected || !report || (photo.keep === true && !photo.requestFailed)
    React.useEffect(() => { setPreviewOpen(false); setIdsOpen(false) }, [photo.id])

    return <div className="afp-stack">
      <div className="afp-inspector-stage">
        <ImagePreview key={photo.id} photo={photo} large retry open={() => setPreviewOpen(true)} openLabel={t('openPhoto')} />
      </div>
      {loading ? <div className="afp-detail-skeleton" role="status" aria-label={t('loading')}><span className="afp-skeleton" /><span className="afp-skeleton" /></div> : null}
      {error ? <p className="afp-notice" role="alert">{t('regionReadFailed')}</p> : null}
      <div className="afp-row afp-inspector-summary">
        <h4>{photoDisplayTitle(photo, t('photoDetails'))}</h4>
        {photo.requestFailed ? <Tag tone="warning">{t('requestFailed')}</Tag>
          : photo.keep === true ? <Tag tone="success">{report ? decisionLabel('kept') : t('kept')}</Tag>
            : photo.keep === false ? <Tag tone="neutral">{report ? decisionLabel('rejected') : t('rejected')}</Tag> : null}
      </div>
      <div className="afp-row">
        <Button
          variant={isSelected ? 'outline' : 'primary'}
          size="sm"
          className="afp-pill-btn"
          disabled={!canSelect}
          onClick={() => (isSelected ? store.removePhoto(photo.id) : store.selectPhoto(photo, sourceCollectionId))}>
          {t(isSelected ? 'removeFromSelection' : 'selectPhoto')}
        </Button>
        <Button variant="ghost" size="sm" className="afp-pill-btn" onClick={() => setPreviewOpen(true)}>{t('openPhoto')}</Button>
      </div>
      {(photo.evidence || photo.moviePosterMetadata) ? <dl className="afp-evidence-sheet">
        {photo.evidence?.posterRole ? <div className="afp-evidence-row"><div className="afp-evidence-head">
          <dt className="afp-evidence-key">{t('evidencePosterRole')}</dt>
          <dd className={`afp-evidence-val${photo.evidence.posterRole === 'standalone-poster' ? ' is-ok' : ' is-err'}`}>{String(photo.evidence.posterRole)}</dd>
        </div></div> : null}
        {photo.evidence?.frameOrientation ? <div className="afp-evidence-row"><div className="afp-evidence-head">
          <dt className="afp-evidence-key">{t('evidenceOrientation')}</dt>
          <dd className={`afp-evidence-val${photo.evidence.frameOrientation === 'portrait' ? ' is-ok' : ' is-warn'}`}>{String(photo.evidence.frameOrientation)}</dd>
        </div></div> : null}
        {(photo.evidence?.posterLanguage || photo.moviePosterMetadata?.posterLanguage) ? <div className="afp-evidence-row"><div className="afp-evidence-head">
          <dt className="afp-evidence-key">{t('evidencePosterLanguage')}</dt>
          <dd className="afp-evidence-val">{t(`posterLang_${String(photo.evidence?.posterLanguage ?? photo.moviePosterMetadata?.posterLanguage)}`)}</dd>
        </div></div> : null}
        {(photo.evidence?.contentType || photo.moviePosterMetadata?.contentType) ? <div className="afp-evidence-row"><div className="afp-evidence-head">
          <dt className="afp-evidence-key">{t('evidenceContentType')}</dt>
          <dd className="afp-evidence-val">{t(`posterGenre_${String(photo.evidence?.contentType ?? photo.moviePosterMetadata?.contentType)}`)}</dd>
        </div></div> : null}
        {photo.evidence?.titleVisibility ? <div className="afp-evidence-row"><div className="afp-evidence-head">
          <dt className="afp-evidence-key">{t('evidenceTitleVisibility')}</dt>
          <dd className="afp-evidence-val">{String(photo.evidence.titleVisibility)}</dd>
        </div></div> : null}
        {photo.moviePosterMetadata?.releaseYear ? <div className="afp-evidence-row"><div className="afp-evidence-head">
          <dt className="afp-evidence-key">{t('evidenceReleaseYear')}</dt>
          <dd className="afp-evidence-val">{photo.moviePosterMetadata.releaseYear}{photo.moviePosterMetadata.uploadDate ? ` (${t('evidenceUploaded')} ${photo.moviePosterMetadata.uploadDate})` : ''}</dd>
        </div></div> : null}
      </dl> : null}
      <dl className="afp-evidence">
        {photo.provider ? <div><dt>{t('provider')}</dt><dd>{photo.provider.replace(/^afpprovider:/i, '')}</dd></div> : null}
        {photo.category ? <div><dt>{t('categoryFilter')}</dt><dd>{t(photo.category)}</dd></div> : null}
        {photo.confidence != null ? <div><dt>{t('modelConfidence')}</dt><dd>{photo.confidence}</dd></div> : null}
        {photo.reason ? <div><dt>{t('decisionFilter')}</dt><dd>{photo.reason}</dd></div> : null}
        {photo.caption ? <div><dt>{t('photoDetails')}</dt><dd>{photo.caption}</dd></div> : null}
      </dl>
      {photo.keywords?.length ? <div className="afp-keywords">{photo.keywords.map(keyword => <Tag key={keyword} tone="neutral">{keyword}</Tag>)}</div> : null}
      {DisclosureRow ? <DisclosureRow
        className="afp-identifiers-disclosure"
        icon={ui.IconChevronDownOutlineRegular ? <ui.IconChevronDownOutlineRegular size={14} /> : undefined}
        title={t('photoIdentifiers')}
        open={idsOpen}
        expandable
        expandOnRowClick
        onToggle={() => setIdsOpen(current => !current)}>
        <dl className="afp-evidence afp-identifiers-dl">
          <div><dt>{t('photoId')}</dt><dd><code>{photo.id}</code></dd></div>
          {photo.guid ? <div><dt>{t('photoGuid')}</dt><dd><code>{photo.guid}</code></dd></div> : null}
        </dl>
      </DisclosureRow> : <details className="afp-identifiers">
        <summary>{t('photoIdentifiers')}</summary>
        <dl>
          <dt>{t('photoId')}</dt><dd>{photo.id}</dd>
          {photo.guid ? <><dt>{t('photoGuid')}</dt><dd>{photo.guid}</dd></> : null}
        </dl>
      </details>}
      <PreviewModal photo={previewOpen ? photo : null} onClose={() => setPreviewOpen(false)} />
    </div>
  }

  function SelectionContent({
    photos,
    onOpen,
    onAddFavorites,
    canAddFavorites = false,
  }: {
    photos: AfpPhoto[]
    onOpen: (photo: AfpPhoto) => void
    onAddFavorites?: () => void
    canAddFavorites?: boolean
  }) {
    return <div className="afp-stack afp-selection-content">
      {photos.length ? <>
        <div className="afp-selection-list">
          {photos.map(photo => {
            const title = photoDisplayTitle(photo, t('photoDetails'))
            const removeButton = <Button
              variant="ghost"
              size="sm"
              className="afp-selection-remove"
              aria-label={`${t('removePhoto')} ${title}`}
              onClick={() => store.removePhoto(photo.id)}>
              {ui.IconCloseOutlineRegular ? <ui.IconCloseOutlineRegular size={14} /> : t('remove')}
            </Button>
            return <div className="afp-selection-item" key={photo.id}>
              <ImagePreview photo={photo} retry open={() => onOpen(photo)} />
              <button type="button" className="afp-selection-open" onClick={() => onOpen(photo)}>
                <span>{title}</span>
              </button>
              {Tooltip ? <Tooltip label={t('removeFromSelection')} side="top" align="end" portal maxWidth={180}>{removeButton}</Tooltip> : removeButton}
            </div>
          })}
        </div>
        <div className="afp-row afp-selection-footer">
          <Button variant="ghost" size="sm" onClick={() => store.clearSelection()}>{t('clearSelection')}</Button>
          {onAddFavorites ? <Button variant="primary" size="sm" disabled={!canAddFavorites} onClick={onAddFavorites}>{t('addFavorites')}</Button> : null}
        </div>
      </> : <div className="afp-session-empty">
        <p>{t('selectionEmpty')}</p>
      </div>}
    </div>
  }

  return { ImagePreview, PreviewModal, PhotoSkeleton, PhotoGrid, ReportGallery, ReviewModal, DetailContent, SelectionContent }
}
