/** @jsxRuntime classic */
/** @jsx React.createElement */
/** @jsxFrag React.Fragment */
/** Remote collection write preview, qualified candidate review (confirm write / batch download), and change history. */
import { photoDisplayTitle } from './afp-photo-labels.js'
import { createSelectField } from './select-field.tsx'
import { createCategoryChoices } from './tasks-page.tsx'
import type { AfpGalleryComponents } from './gallery.tsx'
import { hasAfpCredentials, type AfpHistoryPlan, type AfpPhoto, type AfpState, type AfpStore, type AfpText } from './contract.ts'

function changeTotal(plan: AfpHistoryPlan['plan'], key: 'add' | 'remove') {
  const counts = plan.targets.map(target => (plan.result
    ? plan.result.categories?.find(row => row.category === target.category)?.[key === 'add' ? 'added' : 'removed']
    : target[key]))
  return counts.some(count => count === undefined) ? '—' : counts.reduce((sum, count) => (sum ?? 0) + (count ?? 0), 0)
}

/** @param React Shared React runtime. @param ui Shared primitives. @param t Locale lookup. @param store Shared AFP store. @param gallery Optional gallery primitives for qualified photo previews. @returns Changes page component. */
export function createChangesPage(
  React: typeof import('react'),
  ui: typeof import('@deepseek-ai/dsh-client-ui-primitives/client'),
  t: AfpText,
  store: AfpStore,
  gallery?: AfpGalleryComponents,
) {
  const { Button, Checkbox, DisclosureRow, StateDot, Tag, SegmentedTabs } = ui
  const SelectField = createSelectField(React, ui)
  const CategoryChoices = createCategoryChoices(React, ui, t, store)

  function PlanCard({ state }: { state: AfpState }) {
    const plan = state.plan
    if (!plan) return null
    const expired = !Number.isFinite(plan.expiresAt) || plan.expiresAt <= Date.now()
    return <section className="afp-policy-section afp-plan-card" aria-label={t('confirmation')}>
      <div className="afp-policy-section-head">
        <h3>{t('writePreview')}</h3>
        <Tag tone={expired ? 'warning' : 'success'}>{expired ? t('expired') : t('previewReady')}</Tag>
        {plan.expiresAt ? <small className="afp-section-reload afp-muted">{t('expires')}: {new Date(plan.expiresAt).toLocaleString()}</small> : null}
      </div>
      <div className="afp-callout">
        {ui.IconInfoOutlineRegular ? <ui.IconInfoOutlineRegular size={16} aria-hidden="true" /> : null}
        <p>{t('writeWarning')}</p>
      </div>
      <div className="afp-table-tray">
        <div className="afp-table-scroll">
          <table className="afp-data-table">
            <thead>
              <tr>
                <th scope="col">{t('categories')}</th>
                <th scope="col">{t('targetCollection')}</th>
                <th scope="col" className="afp-num">{t('existingCount')}</th>
                <th scope="col" className="afp-num">{t('remove')}</th>
                <th scope="col" className="afp-num">{t('add')}</th>
              </tr>
            </thead>
            <tbody>
              {plan.categories.map(item => <tr key={item.category}>
                <td><strong>{t(item.category)}</strong></td>
                <td>
                  <span>{item.selectionName}</span>
                  {item.create ? <> <Tag tone="info">{t('createTarget')}</Tag></> : null}
                </td>
                <td className="afp-num">{item.existing ?? '—'}</td>
                <td className="afp-num">{item.remove}</td>
                <td className="afp-num">{item.add}</td>
              </tr>)}
            </tbody>
          </table>
        </div>
        <div className="afp-plan-confirm-bar">
          <Checkbox checked={state.confirmChecked} label={t('confirmRead')} disabled={expired || state.busy} onChange={checked => store.set({ confirmChecked: checked })} />
          <div className="afp-row">
            <Button variant="outline" size="sm" className="afp-pill-btn" disabled={state.busy} onClick={() => store.set({ plan: null, planFingerprint: '', confirmChecked: false })}>
              {t('dismiss')}
            </Button>
            <Button
              variant="primary"
              size="sm"
              className="afp-pill-btn"
              disabled={expired || state.busy || !state.confirmChecked || !state.status?.features?.includes('write')}
              onClick={() => { void store.confirmPlan() }}>
              {t('confirm')}
            </Button>
          </div>
        </div>
      </div>
    </section>
  }

  function HistoryItem({ item }: { item: AfpHistoryPlan }) {
    const [open, setOpen] = React.useState(false)
    const title = `${t(item.plan.operation)} · ${item.plan.targets.map(target => target.name || t(target.category)).join('、')}`
    const totals = `${t(item.plan.result ? 'addedCount' : 'plannedAddedCount')} ${String(changeTotal(item.plan, 'add'))} · ${t(item.plan.result ? 'removedCount' : 'plannedRemovedCount')} ${String(changeTotal(item.plan, 'remove'))}`
    const detailBody = <div className="afp-plan-detail-body">
      <p className="afp-plan-id">{t('changeId')} · <code>{item.id}</code>{item.createdAt ? ` · ${new Date(item.createdAt).toLocaleString()}` : ''}</p>
      <div className="afp-table-tray">
        <div className="afp-table-scroll">
          <table className="afp-data-table">
            <thead>
              <tr>
                <th scope="col">{t('targetCollection')}</th>
                <th scope="col" className="afp-num">{t(item.plan.result ? 'addedCount' : 'plannedAddedCount')}</th>
                <th scope="col" className="afp-num">{t(item.plan.result ? 'removedCount' : 'plannedRemovedCount')}</th>
                <th scope="col">{t('operation')}</th>
              </tr>
            </thead>
            <tbody>
              {item.plan.targets.map(target => {
                const actual = item.plan.result?.categories?.find(row => row.category === target.category)
                return <tr key={target.category}>
                  <td><strong>{target.name || t(target.category)}</strong> <span className="afp-muted">· {t(target.category)}</span></td>
                  <td className="afp-num">{String(item.plan.result ? actual?.added ?? '—' : target.add)}</td>
                  <td className="afp-num">{String(item.plan.result ? actual?.removed ?? '—' : target.remove)}</td>
                  <td><Tag tone={actual?.status === 'completed' ? 'success' : ['failed', 'partial'].includes(actual?.status ?? '') ? 'warning' : 'neutral'}>
                    {t(`planStatus_${actual?.status ?? item.status}`)}
                  </Tag></td>
                </tr>
              })}
            </tbody>
          </table>
        </div>
      </div>
    </div>

    if (DisclosureRow) {
      return <div className="afp-history-sheet-row">
        <DisclosureRow
          icon={ui.IconChevronDownOutlineRegular ? <ui.IconChevronDownOutlineRegular size={14} /> : undefined}
          title={title}
          collapsedContent={<span className="afp-plan-totals">{`${totals}${item.createdAt ? ` · ${new Date(item.createdAt).toLocaleDateString()}` : ''}`}</span>}
          keepContentWhenOpen
          headerAccessory={<Tag tone={item.status === 'completed' ? 'success' : item.status === 'failed' ? 'warning' : 'neutral'}>{t(`planStatus_${item.status}`)}</Tag>}
          open={open}
          expandable
          expandOnRowClick
          onToggle={() => setOpen(current => !current)}>
          {detailBody}
        </DisclosureRow>
      </div>
    }

    return <details className="afp-plan-history">
      <summary>
        <span className="afp-plan-history-main"><strong>{title}</strong></span>
        <span className="afp-plan-totals">{totals}</span>
        <Tag tone={item.status === 'completed' ? 'success' : item.status === 'failed' ? 'warning' : 'neutral'}>{t(`planStatus_${item.status}`)}</Tag>
      </summary>
      {detailBody}
    </details>
  }

  return function ChangesPage({ state }: { state: AfpState }) {
    const runs = state.regions.runs.data?.items?.filter(item => item.kind === 'run') ?? []
    const plansRegion = state.regions.plans
    const plans = plansRegion.data?.items ?? []
    const readEnabled = Boolean(state.status?.features?.includes('read'))
    const writeEnabled = Boolean(state.status?.features?.includes('write'))
    const accountReady = hasAfpCredentials(state.account)
    const selectedRun = runs.find(item => item.id === state.runId)
    const settled = Boolean(selectedRun && ['ready', 'paused'].includes(selectedRun.status) && !selectedRun.run?.pendingBatch)
    const available = state.operation === 'clear' ? undefined : selectedRun?.run?.categories.map(row => row.category)
    const eligible = state.operation === 'clear' || settled && state.selected.every(category => available?.includes(category))
    const [historyOpen, setHistoryOpen] = React.useState(false)
    React.useEffect(() => {
      if (state.tab !== 'changes') setHistoryOpen(false)
    }, [state.tab])
    React.useEffect(() => {
      if (state.tab !== 'changes' || !available?.length || state.busy) return
      if (state.selected.some(category => !available.includes(category))) {
        const matched = state.selected.filter(category => available.includes(category))
        store.set({ selected: matched.length ? matched : available })
      }
    }, [state.tab, selectedRun, state.operation, state.selected, state.busy])
    const tabsId = React.useId()

    const [keptState, setKeptState] = React.useState<{
      runId: string
      items: AfpPhoto[]
      total: number | undefined
      offset: number
      hasMore: boolean
      loading: boolean
      error: boolean
    }>({ runId: '', items: [], total: undefined, offset: 0, hasMore: false, loading: false, error: false })
    const [reloadTick, setReloadTick] = React.useState(0)

    // Auto-select the latest run with qualified images when entering ChangesPage without an active runId.
    React.useEffect(() => {
      if (state.tab !== 'changes' || state.runId || !runs.length) return
      const candidate = runs.find(item =>
        ['ready', 'paused'].includes(item.status)
        && (item.run?.categories ?? []).some(cat => cat.kept > 0)) ?? runs[0]
      if (!candidate) return
      const cats = (candidate.run?.categories ?? []).map(cat => cat.category).filter(Boolean)
      store.set({
        runId: candidate.id,
        ...(cats.length ? { selected: cats } : {}),
      })
    }, [state.tab, state.runId, runs])

    // The report page size belongs to the Host. Photo actions apply only to the visible page.
    const [cursor, setCursor] = React.useState({ runId: '', offsets: [0] })
    const offsets = cursor.runId === state.runId ? cursor.offsets : [0]
    const offset = offsets.at(-1) ?? 0
    const keptCount = selectedRun?.run?.categories.reduce((sum, row) => sum + row.kept, 0)
    const visibleId = state.tab === 'changes' && !historyOpen && state.operation !== 'clear' ? state.runId : ''
    React.useEffect(() => {
      if (!visibleId) return
      const controller = new AbortController()
      const empty = { runId: visibleId, offset, items: [], hasMore: false, total: undefined }
      setKeptState(prev => ({
        ...(prev.runId === visibleId && prev.offset === offset ? prev : empty), loading: true, error: false,
      }))
      void store.readKeptPage(visibleId, offset, controller.signal).then(page => {
        if (controller.signal.aborted) return
        if (offset && offset >= page.total) {
          setCursor({ runId: visibleId, offsets: [0] })
          return
        }
        const items = page.items.filter(item => item.keep === true && !item.requestFailed)
        setKeptState({ runId: visibleId, offset, items, total: page.total, hasMore: page.hasMore, loading: false, error: false })
      }).catch(() => {
        if (!controller.signal.aborted) setKeptState(prev => ({ ...prev, loading: false, error: true }))
      })
      return () => controller.abort()
    }, [visibleId, offset, keptCount, selectedRun?.status, reloadTick])

    const currentPage = keptState.runId === visibleId && keptState.offset === offset
    const qualifiedItems = currentPage ? keptState.items : []
    const total = (currentPage && !keptState.error ? keptState.total : undefined) ?? keptCount
    const changingPage = !currentPage || keptState.loading
    const paged = offset > 0 || keptState.hasMore
    const selectedQualified = qualifiedItems.filter(item => Boolean(state.selectedPhotos[item.id]))
    const isPortraitRun = Boolean(
      selectedRun?.run?.categories?.every(row => row.category === 'movie-poster')
      || (qualifiedItems.length > 0 && qualifiedItems.every(item => item.category === 'movie-poster')),
    )

    const selectAllQualified = () => {
      const next: Record<string, AfpPhoto> = { ...state.selectedPhotos }
      for (const item of qualifiedItems) next[item.id] = item
      store.set({ selectedPhotos: next })
    }

    const triggerBatchDownload = () => {
      const batch = selectedQualified.length > 0 ? selectedQualified : qualifiedItems
      if (!batch.length || !readEnabled || state.busy) return
      const next: Record<string, AfpPhoto> = {}
      for (const item of batch) next[item.id] = item
      store.set({ selectedPhotos: next, collectionAction: 'download' })
    }

    const triggerSelectedFavorites = () => {
      const batch = selectedQualified.length > 0 ? selectedQualified : qualifiedItems
      if (!batch.length || !writeEnabled || !readEnabled || state.busy) return
      const next: Record<string, AfpPhoto> = {}
      for (const item of batch) next[item.id] = item
      store.set({ selectedPhotos: next })
      store.openAddFavorites()
    }

    const ImagePreview = gallery?.ImagePreview

    return <div className="afp-doc-view">
      <article className="afp-doc-page afp-reference-page afp-changes-page">
        <header className="afp-topbar">
          <div className="afp-topbar-title">
            <h2>{t('tab_changes')}</h2>
            {!writeEnabled
              ? <Tag tone="warning">{t('writeDisabled')}</Tag>
              : accountReady
                ? <Tag tone="success">{t('enabled')}</Tag>
                : null}
          </div>
          <div className="afp-topbar-actions">
            <SegmentedTabs size="sm" label={t('tab_changes')} value={historyOpen ? 'history' : 'setup'}
              onChange={next => setHistoryOpen(next === 'history')}
              items={[
                { value: 'setup', id: tabsId + '-setup', panelId: tabsId, label: t('changePreview') },
                { value: 'history', id: tabsId + '-history', panelId: tabsId, label: t('planHistory') + ' · ' + (plansRegion.data?.total ?? plans.length) },
              ]} />
            <Button
              size="sm"
              variant="ghost"
              className="afp-pill-btn"
              disabled={plansRegion.loading}
              aria-label={t('reload')}
              onClick={() => {
                void store.loadHistory('runs')
                void store.loadHistory('plans')
                setReloadTick(n => n + 1)
              }}>
              {plansRegion.loading ? <StateDot state="ongoing" size={14} /> : ui.IconRefreshOutlineRegular ? <ui.IconRefreshOutlineRegular size={14} /> : null}
              {t('reload')}
            </Button>
          </div>
        </header>

        <div id={tabsId} role="tabpanel" aria-labelledby={tabsId + (historyOpen ? '-history' : '-setup')} className="afp-change-body">
          {!historyOpen ? <>
            <div className="afp-scope-bar">
              <span className="afp-scope-icon" aria-hidden="true">
                {ui.IconShieldOutlineRegular ? <ui.IconShieldOutlineRegular size={16} /> : null}
              </span>
              <p>{t('changesScopeNote')}</p>
            </div>

            <section className="afp-settings-card afp-change-setup">
              <div className="afp-change-fields">
                <div className="afp-field">
                  <span>{t('sourceReport')}</span>
                  <SelectField
                    value={state.runId}
                    label={t('sourceReport')}
                    disabled={state.busy || state.operation === 'clear'}
                    options={[
                      { value: '', label: t('chooseReport') },
                      ...runs.map(item => {
                        const keptTotal = (item.run?.categories ?? []).reduce((sum, row) => sum + row.kept, 0)
                        return {
                          value: item.id,
                          label: `${item.createdAt ? new Date(item.createdAt).toLocaleDateString() : t('dateUnknown')} · ${t(`runStatus_${item.status}`)} · ${t('filter_kept')} ${keptTotal} · ${item.id.slice(0, 8)}`,
                        }
                      }),
                    ]}
                    onChange={runId => {
                      const chosen = runs.find(item => item.id === runId)
                      const cats = (chosen?.run?.categories ?? []).map(row => row.category).filter(Boolean)
                      store.set({ runId, ...(cats.length ? { selected: cats } : {}) })
                    }}
                  />
                </div>
                <div className="afp-field">
                  <span>{t('operation')}</span>
                  <SelectField
                    value={state.operation}
                    label={t('operation')}
                    disabled={!writeEnabled || state.busy}
                    options={(['append', 'replace', 'clear'] as const).map(value => ({ value, label: t(value) }))}
                    onChange={operation => store.set({ operation: operation as AfpState['operation'] })}
                  />
                </div>
              </div>
              <div className="afp-field">
                <span>{t('categories')}</span>
                <CategoryChoices state={state} available={available} disabled={!writeEnabled || state.busy} />
              </div>
              <footer className="afp-settings-footer">
                <small>{t(state.operation === 'clear' ? 'clearPreviewHint' : selectedRun?.status === 'running' ? 'runningPreviewHint' : !settled ? 'settledRunRequired' : 'previewOnlyHint')}</small>
                <Button
                  variant="primary"
                  aria-busy={state.busy}
                  disabled={!writeEnabled || !eligible || !state.selected.length || (state.operation !== 'clear' && !state.runId) || state.busy}
                  onClick={() => { void store.previewPlan() }}>
                  {state.busy ? <StateDot state="ongoing" size={14} /> : null}
                  {t('previewWrite')}
                </Button>
              </footer>
            </section>

            <PlanCard state={state} />
            {state.regions.runs.error ? <div className="afp-notice afp-row" role="alert">
              {t('regionReadFailed')}
              <Button variant="ghost" size="sm" onClick={() => { void store.loadHistory('runs') }}>{t('retry')}</Button>
            </div> : null}
            {state.operation !== 'clear' && state.runId ? <section className="afp-settings-card afp-changes-candidates" aria-label={t('qualifiedCandidatesHeading')}>
              <div className="afp-changes-candidates-head">
                <div>
                  <h3>{t('qualifiedCandidatesHeading')} <span className="afp-count">{total ?? '—'}</span></h3>
                  <p>{t('qualifiedCandidatesDesc')}</p>
                </div>
                <div className="afp-changes-candidates-actions">
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={!qualifiedItems.length || state.busy}
                    onClick={selectAllQualified}>
                    {t(paged ? 'selectKeptPage' : 'selectAllKept')}
                  </Button>
                  {selectedQualified.length > 0 ? <Button
                    size="sm"
                    variant="ghost"
                    disabled={state.busy}
                    onClick={() => store.clearSelection()}>
                    {t('clearSelection')}
                  </Button> : null}
                </div>
              </div>

              {changingPage && !qualifiedItems.length ? <div className="afp-empty afp-empty-compact" role="status" aria-label={t('loading')}>
                <StateDot state="ongoing" />
              </div> : null}

              {currentPage && keptState.error ? <div className="afp-notice afp-row" role="alert">
                <span>{t('regionReadFailed')}</span>
                <Button size="sm" variant="ghost" className="afp-pill-btn" onClick={() => setReloadTick(n => n + 1)}>{t('retry')}</Button>
              </div> : null}

              {!changingPage && !keptState.error && !qualifiedItems.length ? <div className="afp-empty afp-empty-compact">
                <p>{t('noQualifiedCandidates')}</p>
              </div> : null}

              {qualifiedItems.length > 0 ? <>
                <div className="afp-changes-action-bar">
                  {paged ? <div className="afp-row afp-qualified-pages">
                    <Button size="sm" variant="ghost" disabled={!offset || changingPage}
                      onClick={() => setCursor({ runId: state.runId, offsets: offsets.slice(0, -1) })}>{t('previousKept')}</Button>
                    <span>{offset + 1}–{offset + qualifiedItems.length} / {total}</span>
                    <Button size="sm" variant="ghost" disabled={!keptState.hasMore || changingPage}
                      onClick={() => setCursor({ runId: state.runId, offsets: [...offsets, offset + qualifiedItems.length] })}>{t('nextKept')}</Button>
                  </div> : null}
                  {selectedQualified.length ? <small>{t('selectedPhotoCount', { count: selectedQualified.length })}</small> : null}
                  <div className="afp-changes-action-buttons">
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={!readEnabled || state.busy}
                      onClick={triggerBatchDownload}>
                      {ui.IconDownloadOutlineRegular ? <ui.IconDownloadOutlineRegular size={14} /> : null}
                      {t(selectedQualified.length ? 'downloadSelectedKept' : paged ? 'downloadKeptPage' : 'batchDownloadKept')}
                    </Button>
                    {selectedQualified.length > 0 ? <Button
                      size="sm"
                      variant="outline"
                      disabled={!writeEnabled || !readEnabled || state.busy || selectedQualified.length > 120}
                      onClick={triggerSelectedFavorites}>
                      {t('addSelectedToCollection')}
                    </Button> : null}
                  </div>
                </div>
                <ul className={`afp-changes-review-grid${isPortraitRun ? ' is-portrait' : ''}`}>
                  {qualifiedItems.map(item => {
                    const selected = Boolean(state.selectedPhotos[item.id])
                    const title = photoDisplayTitle(item, t('photoDetails'))
                    return <li
                      key={`${item.category ?? ''}:${item.id}`}
                      className="afp-changes-card"
                      data-selected={selected ? 'true' : undefined}>
                      <button
                        type="button"
                        className="afp-card-select-btn"
                        aria-pressed={selected}
                        aria-label={`${t(selected ? 'removeFromSelection' : 'selectPhoto')} ${title}`}
                        data-selected={selected || undefined}
                        onClick={() => store.togglePhoto(item)}>
                        {ui.IconCheckOutlineRegular ? <ui.IconCheckOutlineRegular size={15} aria-hidden="true" /> : null}
                      </button>
                      <div
                        className="afp-changes-thumb"
                        role="button"
                        tabIndex={0}
                        aria-label={`${t(selected ? 'removeFromSelection' : 'selectPhoto')} ${title}`}
                        onClick={() => store.togglePhoto(item)}
                        onKeyDown={event => {
                          if (event.key === 'Enter' || event.key === ' ') {
                            event.preventDefault()
                            store.togglePhoto(item)
                          }
                        }}>
                        {ImagePreview ? <ImagePreview photo={item} retry openLabel={title} /> : null}
                        {item.confidence != null ? <span className="afp-card-confidence">{item.confidence}</span> : null}
                      </div>
                      <div className="afp-changes-card-body">
                        <span className="afp-changes-card-title" title={title}>{title}</span>
                        <div className="afp-changes-card-meta">
                          {item.category ? <Tag tone="success">{t(item.category)}</Tag> : null}
                          {item.moviePosterMetadata?.releaseYear ? <span>{item.moviePosterMetadata.releaseYear}</span> : null}
                          {item.moviePosterMetadata?.posterLanguage && item.moviePosterMetadata.posterLanguage !== 'unknown'
                            ? <span>{t(`posterLang_${item.moviePosterMetadata.posterLanguage}`)}</span> : null}
                        </div>
                      </div>
                    </li>
                  })}
                </ul>
              </> : null}
            </section> : null}

          </> : <section className="afp-policy-section">
              <div className="afp-policy-section-head">
                <h3>{t('planHistory')}</h3>
                <span className="afp-count">{plansRegion.data?.total ?? plans.length}</span>
              </div>
              {plansRegion.error ? <div className="afp-notice afp-row" role="alert">
                <span>{t('regionReadFailed')}</span>
                <Button variant="ghost" size="sm" className="afp-pill-btn" onClick={() => { void store.loadHistory('plans') }}>{t('retry')}</Button>
              </div> : null}
              {!plans.length && plansRegion.loading ? <div className="afp-empty afp-empty-compact" role="status" aria-label={t('loading')}><StateDot state="ongoing" /></div> : null}
              {!plans.length && !plansRegion.loading && !plansRegion.error ? <div className="afp-empty afp-empty-compact">
                <span className="afp-empty-icon" aria-hidden="true">{ui.IconRefreshOutlineRegular ? <ui.IconRefreshOutlineRegular size={18} /> : null}</span>
                <p>{t('noPlanHistory')}</p>
              </div> : null}
              {plans.length > 0 ? <div className="afp-history-sheet">
                {plans.map(item => <HistoryItem key={item.id} item={item} />)}
              </div> : null}
              {plansRegion.data?.hasMore ? <div className="afp-load-row">
                <Button variant="outline" size="sm" disabled={plansRegion.loading} onClick={() => { void store.loadHistory('plans', { more: true }) }}>{t('loadMore')}</Button>
              </div> : null}
          </section>}
        </div>
      </article>
    </div>
  }
}
