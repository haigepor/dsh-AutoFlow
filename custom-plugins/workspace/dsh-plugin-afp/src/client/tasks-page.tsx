/** @jsxRuntime classic */
/** @jsx React.createElement */
/** @jsxFrag React.Fragment */
/** Visual screening tasks, HeroUI tray launcher, capsule decision tabs, history inspector and Hero modals. */
import { formatTaskProgress } from './afp-task-progress.js'
import { createDiagnosticsPanel } from './afp-diagnostics-panel.js'
import { createHeroModal } from './hero-modal.tsx'
import { createSelectField } from './select-field.tsx'
import { createInspectorPane, createInspectorWidthHook } from './inspector-pane.tsx'
import type { AfpGalleryComponents } from './gallery.tsx'
import type { AfpCategory, AfpState, AfpStore, AfpText } from './contract.ts'
import { AFP_CATEGORIES, hasAfpCredentials } from './contract.ts'

const RUN_DOT_STATES: Record<string, 'ongoing' | 'done' | 'idle' | 'error'> = {
  running: 'ongoing',
  ready: 'done',
  paused: 'idle',
  failed: 'error',
}

/** @param React Shared React runtime. @param ui Shared primitives. @param t Locale lookup. @param store Shared AFP store. @returns Compact pill category choices with binding trigger. */
export function createCategoryChoices(
  React: typeof import('react'),
  ui: typeof import('@deepseek-ai/dsh-client-ui-primitives/client'),
  t: AfpText,
  store: AfpStore,
) {
  const { Checkbox, Button, Tooltip } = ui
  return function CategoryChoices({ state, disabled, available }: { state: AfpState; disabled?: boolean; available?: string[] | undefined }) {
    const bindings = state.regions.collections.data?.bindings ?? []
    return <div className="afp-category-pills">
      {AFP_CATEGORIES.filter(category => !available || available.includes(category)).map((category: AfpCategory) => {
        const checked = state.selected.includes(category)
        const binding = bindings.find(item => item.category === category)
        const label = binding?.name ? `${t(category)} · ${binding.name}` : t(category)
        const trigger = <Button
          type="button"
          variant="ghost"
          size="sm"
          className="afp-binding-trigger"
          disabled={state.busy}
          aria-label={`${t('manageCategoryBinding')} · ${t(category)}`}
          onClick={event => { event.stopPropagation(); void store.openBinding(category) }}>
          {ui.IconEditOutlineRegular ? <ui.IconEditOutlineRegular size={12} /> : t('editBinding')}
        </Button>
        return <div key={category} className="afp-category-chip" data-checked={checked || undefined} data-disabled={Boolean(disabled) || undefined}>
          <Checkbox
            checked={checked}
            disabled={Boolean(disabled)}
            label={label}
            onChange={next => {
              const selected = next
                ? [...new Set([...state.selected, category])]
                : state.selected.filter(item => item !== category)
              store.set({ selected })
            }}
          />
          {Tooltip ? <Tooltip label={binding?.name ? `${t('manageCategoryBinding')}: ${binding.name}` : t('manageCategoryBinding')} side="top" portal>{trigger}</Tooltip> : trigger}
        </div>
      })}
    </div>
  }
}

/** @param React Shared React runtime. @param ui Shared primitives. @param t Locale lookup. @param store Shared AFP store. @param gallery Shared gallery surfaces. @returns TasksPage, LiveTasks and BindingDialog. */
export function createTasksFeature(
  React: typeof import('react'),
  ui: typeof import('@deepseek-ai/dsh-client-ui-primitives/client'),
  t: AfpText,
  store: AfpStore,
  gallery: AfpGalleryComponents,
) {
  const { Button, Checkbox, Input, Menu, SegmentedTabs, StateDot, Tag } = ui
  const HeroModal = createHeroModal(React, ui)
  const SelectField = createSelectField(React, ui)
  const InspectorPane = createInspectorPane(React, ui)
  const useInspectorWidth = createInspectorWidthHook(React)
  const CategoryChoices = createCategoryChoices(React, ui, t, store)
  const DiagnosticsPanel = createDiagnosticsPanel(React, ui, t, store) as import('react').ComponentType<{
    runId: string
    initiallyOpen?: boolean
    standalone?: boolean
  }>

  function BindingDialog({ state }: { state: AfpState }) {
    const category = state.bindingCategory
    const existing = (state.regions.collections.data?.bindings ?? []).find(item => item.category === category)
    const [collectionId, setCollectionId] = React.useState('')
    React.useEffect(() => { setCollectionId(existing?.id ?? '') }, [category, existing?.id])
    if (!category) return null

    const region = state.regions.collections
    const collections = (region.data?.items ?? []).filter(item => item.name?.trim() && !item.readOnly)
    const selected = collections.find(item => item.id === collectionId)
    const saveDisabled = state.bindingBusy || region.loading || !selected || Boolean(region.error)
    const close = () => { if (!state.bindingBusy) store.set({ bindingCategory: '', bindingError: '' }) }

    return <HeroModal
      open
      title={`${t('manageCategoryBinding')} · ${t(category)}`}
      description={t('bindingHint')}
      closeLabel={t('close')}
      closeDisabled={state.bindingBusy}
      icon={ui.IconFolderCloseRegular ? <ui.IconFolderCloseRegular size={20} /> : undefined}
      onClose={close}
      className="afp-binding-modal"
      footer={<div className="afp-dialog-footer">
        {existing ? <Button
          variant="outline"
          disabled={state.bindingBusy}
          onClick={() => { void store.saveBinding(category, null) }}>
          {t('deleteBinding')}
        </Button> : null}
        <Button variant="outline" disabled={state.bindingBusy} onClick={close}>{t('cancel')}</Button>
        <Button
          variant="primary"
          disabled={saveDisabled}
          aria-busy={state.bindingBusy}
          onClick={() => { if (selected) void store.saveBinding(category, selected.id) }}>
          {state.bindingBusy ? <StateDot state="ongoing" size={14} /> : null}
          {t(existing ? 'editBinding' : 'addBinding')}
        </Button>
      </div>}>
      <div className="afp-stack">
        {region.loading ? <div className="afp-empty afp-empty-compact" role="status" aria-label={t('loading')}><StateDot state="ongoing" /></div> : null}
        {region.error ? <div className="afp-notice afp-row" role="alert">
          <span>{t('regionReadFailed')}</span>
          <Button variant="ghost" size="sm" className="afp-pill-btn" onClick={() => { void store.loadCollections() }}>{t('retry')}</Button>
        </div> : null}
        {!region.loading && !region.error ? <div className="afp-field">
          <span>{t('chooseCollection')}</span>
          <SelectField
            value={collectionId}
            label={t('chooseCollection')}
            disabled={!collections.length || state.bindingBusy}
            options={[
              { value: '', label: t(collections.length ? 'chooseCollection' : 'noPrivateCollections'), disabled: true },
              ...collections.map(item => ({ value: item.id, label: item.name ?? item.id })),
            ]}
            onChange={setCollectionId}
          />
        </div> : null}
        {state.bindingError ? <p className="afp-notice" role="alert">{t('bindingSaveFailed')}</p> : null}
      </div>
    </HeroModal>
  }

  function LiveTasks({ state }: { state: AfpState }) {
    const [section, setSection] = React.useState<'tasks' | 'downloads'>('tasks')
    const tasks = state.status?.tasks ?? []
    const downloads = state.status?.downloads ?? []
    const activeTaskIds = new Set(tasks.map(task => task.taskId))
    const tabsId = React.useId()
    const panelId = `${tabsId}-panel`

    return <section className="afp-activity-panel" aria-label={t('taskActivity')}>
      <SegmentedTabs
        className="afp-activity-tabs"
        size="sm"
        label={t('taskActivity')}
        value={section}
        onChange={setSection}
        items={[
          { value: 'tasks', id: `${tabsId}-tasks`, panelId, label: <>{t('liveTasks')} <span className="afp-count">{tasks.length}</span></> },
          { value: 'downloads', id: `${tabsId}-downloads`, panelId, label: <>{t('downloadTasks')} <span className="afp-count">{downloads.length}</span></> },
        ]}
      />
      <div id={panelId} role="tabpanel" className="afp-activity-body">
        {section === 'tasks' && tasks.length ? <div className="afp-stack">
          {tasks.map(task => <article className="afp-live-row" key={task.taskId}>
            <StateDot state="ongoing" />
            <div className="afp-live-copy">
              <strong>{task.feature ? t(`feature_${task.feature}`) || task.feature : t('liveTasks')}</strong>
              {task.runId ? <p>{t('runId')}: <code>{task.runId}</code></p> : null}
              {task.progress ? <p>{formatTaskProgress(task.progress, t) || t('liveTasks')}</p> : null}
            </div>
            <Button variant="outline" size="sm" className="afp-pill-btn" disabled={state.busy} onClick={() => { void store.invoke('cancel', { taskId: task.taskId }) }}>{t('cancel')}</Button>
          </article>)}
        </div> : null}

        {section === 'downloads' && downloads.length ? <div className="afp-stack">
          {downloads.map(record => {
            const processed = Math.min(record.total, record.completed + record.failed + record.pending + (record.cancelled ?? 0))
            return <details className="afp-download-task" key={record.id}>
              <summary>
                <span className="afp-download-task-icon" aria-hidden="true">{ui.IconDownloadOutlineRegular ? <ui.IconDownloadOutlineRegular size={18} /> : null}</span>
                <span className="afp-download-task-title">
                  <strong>{t('downloadTask')}</strong>
                  <time>{record.updatedAt ? new Date(record.updatedAt).toLocaleString() : t('dateUnknown')}</time>
                </span>
                <Tag tone={record.status === 'completed' ? 'success' : ['failed', 'interrupted', 'partial'].includes(record.status) ? 'warning' : 'neutral'}>
                  {t(`downloadStatus_${record.status}`)}
                </Tag>
                <span className="afp-download-task-counts">
                  <span>{t('completed')} <strong>{record.completed}/{record.total}</strong></span>
                  <span>{t('failedCount')} <strong>{record.failed}</strong></span>
                  <span>{t('pendingCount')} <strong>{record.pending}</strong></span>
                  {record.cancelled ? <span>{t('downloadStatus_cancelled')} <strong>{record.cancelled}</strong></span> : null}
                </span>
                <progress max={Math.max(1, record.total)} value={processed} aria-label={t('downloadProcessed').replace('{count}', String(processed)).replace('{total}', String(record.total))} />
              </summary>
              <div className="afp-download-task-files">
                {(record.items ?? []).map(item => <p key={item.photoId}>
                  <span>{item.fileName || item.title || item.photoId}</span>
                  <Tag tone={item.status === 'completed' ? 'success' : ['failed', 'pending'].includes(item.status) ? 'warning' : 'neutral'}>{t(`downloadStatus_${item.status}`)}</Tag>
                  {item.errorCode === 'purchase-pending' ? <span className="afp-muted">{t('purchasePending')}</span>
                    : item.errorCode === 'host-stopped' ? <span className="afp-muted">{t('hostStopped')}</span> : null}
                </p>)}
              </div>
              {record.taskId && activeTaskIds.has(record.taskId) ? <Button variant="ghost" size="sm" className="afp-pill-btn" disabled={state.busy} onClick={() => { void store.cancelDownload(record.taskId!) }}>{t('cancel')}</Button> : null}
            </details>
          })}
        </div> : null}

        {(section === 'tasks' && !tasks.length) || (section === 'downloads' && !downloads.length) ? <div className="afp-empty afp-empty-compact" role="status">
          <span className="afp-empty-icon" aria-hidden="true">{ui.IconDownloadOutlineRegular ? <ui.IconDownloadOutlineRegular size={18} /> : null}</span>
          <p>{t(section === 'tasks' ? 'noLiveTasks' : 'noDownloadTasks')}</p>
        </div> : null}
      </div>
    </section>
  }

  function TasksPage({
    state,
    onOpenAccount,
    onOpenChanges,
    onOpenActivity: _onOpenActivity,
  }: {
    state: AfpState
    onOpenAccount: () => void
    onOpenChanges: () => void
    onOpenActivity: () => void
  }) {
    const [inspectorOpen, setInspectorOpen] = React.useState(true)
    const [resumeOpen, setResumeOpen] = React.useState(false)
    const [resumeDraft, setResumeDraft] = React.useState('')
    const [runStripExpanded, setRunStripExpanded] = React.useState(false)
    const [runMenuOpen, setRunMenuOpen] = React.useState(false)
    const [diagnosticsOpen, setDiagnosticsOpen] = React.useState(false)
    const [batchManageMode, setBatchManageMode] = React.useState(false)
    const [showTop, setShowTop] = React.useState(false)
    const scroller = React.useRef<HTMLDivElement>(null)
    const inspectorId = React.useId()
    const statusTabsId = React.useId()
    const resultsPanelId = React.useId()
    const validationId = React.useId()
    const { width, setWidth, dragging, setDragging } = useInspectorWidth()

    React.useEffect(() => { setDiagnosticsOpen(false); setRunStripExpanded(false) }, [state.runId])

    const activeRefresh = Boolean(state.status?.features?.includes('refresh'))
    const credentialsReady = hasAfpCredentials(state.account)
    const visionReady = Boolean(state.account?.visionConfigured)
    const ready = activeRefresh && credentialsReady && visionReady
    const targetVal = state.targetPerCategory
    const thresholdVal = state.threshold
    const validNumbers = targetVal !== null && Number.isInteger(targetVal) && targetVal >= 1 && targetVal <= 1000
      && thresholdVal !== null && Number.isFinite(thresholdVal) && thresholdVal >= 0.8 && thresholdVal <= 1

    const runsRegion = state.regions.runs
    const runs = runsRegion.data?.items ?? []
    const manualReload = runsRegion.loading && runsRegion.loadMode === 'manual'
    const activeTaskFor = (id: string) => (state.status?.tasks ?? []).find(task => task.runId === id && task.feature === 'refresh')
    const canPauseRun = (id: string) => Boolean(activeTaskFor(id) && activeRefresh)
    const canDeleteRun = (id: string) => !activeTaskFor(id) && runs.find(row => row.id === id)?.status !== 'running'
    const selectedRuns = state.selectedRuns ?? []
    const runningTasksCount = (state.status?.tasks ?? []).length

    const reportRegion = state.regions.run
    const report = reportRegion.data
    const reportItems = report?.items ?? []
    const runSummary = report?.run
    const noReviewed = Boolean(runSummary?.categories.every(row => row.reviewed === 0))
    const reportEmpty = !reportItems.length || (noReviewed && !reportItems.some(item => item.requestFailed))
    const selectedPhotos = Object.values(state.selectedPhotos)
    const keptItems = reportItems.filter(item => item.keep === true && !item.requestFailed)
    const canAddFavorites = selectedPhotos.length > 0 && selectedPhotos.length <= 120 && !state.busy && !state.collectionSelecting
      && Boolean(state.status?.features?.includes('read')) && Boolean(state.status?.features?.includes('write'))

    const inspecting = state.tab === 'tasks' ? state.detail : null
    const inspectorMode: 'detail' | 'selection' | 'runs' = inspecting ? 'detail' : state.selectionOpen ? 'selection' : 'runs'

    const requestRunAction = (operation: 'pause-run' | 'delete-run', ids: string[]) => {
      const eligible = ids.filter(id => (operation === 'pause-run' ? canPauseRun(id) : canDeleteRun(id)))
      if (eligible.length) store.set({ runAction: { operation, ids: eligible, skipped: ids.length - eligible.length } })
    }

    const submitRefresh = (event: import('react').FormEvent) => {
      event.preventDefault()
      if (!ready || state.busy || !state.selected.length || !validNumbers) return
      void store.invoke('refresh', { categories: state.selected, targetPerCategory: targetVal, threshold: thresholdVal })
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
      const count = decisionCount(decision)
      return {
        value: decision,
        id: `${statusTabsId}-${decision}`,
        panelId: resultsPanelId,
        label: <>{t(`filter_${decision}`)}{count !== null ? <> <span className="afp-count">{count}</span></> : null}</>,
      }
    }) as [
      { value: 'all' | 'kept' | 'rejected' | 'failed'; id: string; panelId: string; label: import('react').ReactNode },
      ...{ value: 'all' | 'kept' | 'rejected' | 'failed'; id: string; panelId: string; label: import('react').ReactNode }[],
    ]

    const runCategories = runSummary ? AFP_CATEGORIES.filter(category => runSummary.categories.some(row => row.category === category)) : []

    const inspectorHeaderActions = inspectorMode === 'runs' ? <>
      {runs.length > 0 ? <Button
        size="sm"
        variant="ghost"
        className="afp-pill-btn"
        disabled={state.busy || manualReload}
        onClick={() => {
          setBatchManageMode(current => {
            if (current) store.set({ selectedRuns: [] })
            return !current
          })
        }}>
        {t(batchManageMode ? 'doneManaging' : 'manageReports')}
      </Button> : null}
      <Button
        size="sm"
        variant="ghost"
        className="afp-icon-btn"
        disabled={runsRegion.loading && runsRegion.loadMode !== 'auto'}
        aria-label={t('reload')}
        title={t('reload')}
        onClick={() => { void store.loadHistory('runs', { mode: 'manual' }) }}>
        {runsRegion.loading && runsRegion.loadMode !== 'auto'
          ? <StateDot state="ongoing" size={14} />
          : ui.IconRefreshOutlineRegular ? <ui.IconRefreshOutlineRegular size={15} /> : t('reload')}
      </Button>
    </> : null

    const backToTop = () => {
      const target = scroller.current
      if (!target) return
      target.focus({ preventScroll: true })
      target.scrollTo({ top: 0, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' })
    }

    return <div
      className="afp-split-page"
      data-inspector-open={inspectorOpen}
      data-dragging={dragging || undefined}
      style={{ '--afp-inspector': `${width}px` } as import('react').CSSProperties}>
      <div className="afp-tasks-stage">
        <div
          ref={scroller}
          className="afp-page afp-tasks-page"
          tabIndex={-1}
          onScroll={event => setShowTop(event.currentTarget.scrollTop > event.currentTarget.clientHeight / 2)}>
          <header className="afp-topbar">
            <div className="afp-topbar-title">
              <h2>{t('tab_tasks')}</h2>
              {runningTasksCount > 0 ? <Tag tone="info">{runningTasksCount} {t('running')}</Tag> : null}
            </div>
            <div className="afp-topbar-actions">
              {state.status?.features?.includes('write') ? <Button size="sm" variant="ghost" className="afp-pill-btn" onClick={onOpenChanges}>
                {ui.IconFolderOpenOutlineRegular ? <ui.IconFolderOpenOutlineRegular size={14} /> : null}
                {t('previewWrite')}
              </Button> : null}
              <Button
                type="button"
                size="sm"
                variant="ghost"
                className="afp-inspector-toggle"
                aria-controls={inspectorId}
                aria-expanded={inspectorOpen}
                title={t(inspectorOpen ? 'hideSidebar' : 'showSidebar')}
                onClick={() => setInspectorOpen(current => !current)}>
                {ui.IconPanelLeftOutlineRegular ? <ui.IconPanelLeftOutlineRegular size={14} className="afp-panel-icon" /> : null}
                {t('runHistory')}
                {runs.length > 0 ? <span className="afp-count">{runsRegion.data?.total ?? runs.length}</span> : null}
              </Button>
            </div>
          </header>

          {!ready ? <div className="afp-callout">
            {ui.IconSettingsOutlineRegular ? <ui.IconSettingsOutlineRegular size={16} aria-hidden="true" /> : null}
            <p>{t('refreshPrerequisite')}</p>
            <Button variant="outline" size="sm" className="afp-pill-btn" onClick={onOpenAccount}>{t('openAccountSettings')}</Button>
          </div> : null}

          <form className="afp-command" onSubmit={submitRefresh}>
            <div className="afp-command-input-row afp-refresh-command-top">
              <div className="afp-refresh-categories">
                <CategoryChoices state={state} disabled={!ready || state.busy} />
              </div>
              <Button
                className="afp-command-submit afp-pill-btn"
                variant="primary"
                type="submit"
                aria-busy={state.busy}
                disabled={!ready || state.busy || !state.selected.length || !validNumbers}>
                {state.busy ? <StateDot state="ongoing" size={14} /> : ui.IconSearchOutlineRegular ? <ui.IconSearchOutlineRegular size={15} /> : null}
                {t('startRefresh')}
              </Button>
            </div>
            <div className="afp-command-head">
              <div className="afp-command-options afp-refresh-options">
                <label className="afp-inline-field">
                  <span>{t('targetPerCategory')}</span>
                  <Input
                    className="afp-input afp-compact-number"
                    disabled={!ready || state.busy}
                    type="number"
                    min={1}
                    max={1000}
                    step={1}
                    aria-label={t('targetPerCategory')}
                    aria-describedby={ready && !validNumbers ? validationId : undefined}
                    aria-invalid={ready && (targetVal === null || !Number.isInteger(targetVal) || targetVal < 1 || targetVal > 1000)}
                    value={targetVal ?? ''}
                    onChange={event => store.set({ targetPerCategory: Number(event.target.value) })}
                  />
                </label>
                <label className="afp-inline-field">
                  <span>{t('threshold')}</span>
                  <Input
                    className="afp-input afp-compact-number"
                    disabled={!ready || state.busy}
                    type="number"
                    min={0.8}
                    max={1}
                    step={0.01}
                    aria-label={t('threshold')}
                    aria-describedby={ready && !validNumbers ? validationId : undefined}
                    aria-invalid={ready && (thresholdVal === null || !Number.isFinite(thresholdVal) || thresholdVal < 0.8 || thresholdVal > 1)}
                    value={thresholdVal ?? ''}
                    onChange={event => store.set({ threshold: Number(event.target.value) })}
                  />
                </label>
                <div className="afp-command-divider-group">
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    aria-expanded={resumeOpen}
                    onClick={() => setResumeOpen(current => !current)}>
                    {t('resumeRun')}
                    {ui.IconChevronDownOutlineRegular ? <ui.IconChevronDownOutlineRegular size={12} className={resumeOpen ? 'afp-chevron-open' : undefined} /> : null}
                  </Button>
                </div>
              </div>
            </div>
            {ready && !validNumbers ? <div className="afp-command-body">
              <p id={validationId} className="afp-field-error" role="status">{t('refreshInvalidValues')}</p>
            </div> : null}
            {resumeOpen ? <div className="afp-command-body afp-resume-inline">
              <Input
                className="afp-input"
                value={resumeDraft}
                aria-label={t('resumeRunId')}
                placeholder={t('resumeRunId')}
                onChange={event => setResumeDraft(event.target.value)}
              />
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={!activeRefresh || !resumeDraft.trim() || state.busy}
                onClick={() => { void store.invoke('refresh', { runId: resumeDraft.trim() }) }}>
                {t('resume')}
              </Button>
            </div> : null}
          </form>

          {state.runId && reportRegion.data && runSummary ? <section className="afp-run-strip" data-expanded={runStripExpanded || undefined} aria-label={t('runReport')}>
            <div className="afp-run-summary">
              <div className="afp-run-meta">
                <StateDot state={RUN_DOT_STATES[runSummary.status] ?? 'idle'} />
                <span className="afp-run-status">{t(`runStatus_${runSummary.status}`)}</span>
                {summaryTotals ? <Tag tone="success">{t('filter_kept')} {summaryTotals.kept}/{summaryTotals.target}</Tag> : null}
                <span className="afp-run-sep" aria-hidden="true">·</span>
                <span className="afp-run-skill" title={runSummary.categories.map(row => t(row.category)).join('、')}>
                  {runSummary.categories.map(row => t(row.category)).join('、')}
                </span>
                {summaryTotals && summaryTotals.failed > 0 ? <Tag tone="warning">{t('requestFailures')} {summaryTotals.failed}</Tag> : null}
              </div>
              <div className="afp-run-bar-controls">
                {selectedPhotos.length > 0 ? <div className="afp-row afp-selection-bar">
                  <small role="status">{t('selectedPhotoCount').replace('{count}', String(selectedPhotos.length))}</small>
                  <Button size="sm" variant="ghost" disabled={state.busy} onClick={() => store.clearSelection()}>{t('clearSelection')}</Button>
                  <Button size="sm" variant="primary" disabled={!canAddFavorites} onClick={() => store.openAddFavorites()}>{t('addFavorites')}</Button>
                </div> : null}
                <Button size="sm" variant="ghost" className="afp-pill-btn" onClick={() => setDiagnosticsOpen(true)}>{t('diagnosticsTitle')}</Button>
                {Menu ? <Menu
                  portal
                  align="end"
                  compact
                  autoFocus
                  open={runMenuOpen}
                  onClose={() => setRunMenuOpen(false)}
                  items={[
                    { id: 'select-kept', label: t('selectAllKept'), disabled: !keptItems.length || state.busy },
                    ...(selectedPhotos.length > 0 ? [{ id: 'clear', label: t('clearSelection'), disabled: state.busy }] : []),
                    { id: 'selection', label: `${t('selectionList')} (${selectedPhotos.length})` },
                    { type: 'separator' as const, id: 'run-sep' },
                    ...(canPauseRun(state.runId) ? [{ id: 'pause', label: t('pauseReport'), disabled: state.busy }] : []),
                    ...(canDeleteRun(state.runId) ? [{ id: 'delete', label: t('deleteReport'), danger: true, disabled: state.busy }] : []),
                  ]}
                  onSelect={action => {
                    setRunMenuOpen(false)
                    if (action === 'select-kept') { for (const item of keptItems) store.selectPhoto(item) }
                    else if (action === 'clear') store.clearSelection()
                    else if (action === 'selection') { store.closePhoto(); store.set({ selectionOpen: true }); setInspectorOpen(true) }
                    else if (action === 'pause') requestRunAction('pause-run', [state.runId])
                    else if (action === 'delete') requestRunAction('delete-run', [state.runId])
                  }}
                  anchor={<Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    className="afp-run-menu-btn"
                    aria-label={t('reportMore')}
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
                const outcomes: [string, number, 'success' | 'neutral' | 'warning'][] = [
                  ['filter_kept', row.kept, 'success'],
                  ['filter_rejected', rejected, 'neutral'],
                  ['requestFailures', failed, 'warning'],
                ]
                return <div key={row.category} className="afp-run-category-line">
                  <div className="afp-run-category-head">
                    <strong>{t(row.category)}</strong>
                    <Tag tone="quiet">{t('reportTarget').replace('{count}', String(row.target))}</Tag>
                    <span className="afp-run-category-stats">
                      {t('reviewedCount')} {reviewed} · {t('filter_kept')} {row.kept} · {t('filter_rejected')} {rejected}{failed ? ` · ${t('requestFailures')} ${failed}` : ''}
                    </span>
                  </div>
                  {outcomes.some(([, value]) => value > 0) ? <div className="afp-report-distribution" aria-hidden="true">
                    {outcomes.filter(([, value]) => value > 0).map(([key, value, tone]) => <span key={key} data-tone={tone} style={{ flexGrow: value }} />)}
                  </div> : null}
                </div>
              })}
            </div> : null}
          </section> : null}

          {state.runId && reportRegion.data ? <section className="afp-stack afp-results" aria-label={t('resultsHeading')}>
            <div className="afp-filter-bar">
              <SegmentedTabs
                className="afp-status-tabs"
                size="sm"
                label={t('decisionFilter')}
                value={state.reportFilter}
                onChange={decision => { void store.openRun(state.runId, { category: state.reportCategory, decision }) }}
                items={decisionItems}
              />
              {runCategories.length > 1 ? <div className="afp-potential-filters" role="group" aria-label={t('categoryFilter')}>
                <Button
                  size="sm"
                  variant="ghost"
                  aria-pressed={state.reportCategory === ''}
                  onClick={() => { void store.openRun(state.runId, { category: '', decision: state.reportFilter }) }}>
                  {t('allCategories')}
                </Button>
                {runCategories.map(category => <Button
                  key={category}
                  size="sm"
                  variant="ghost"
                  aria-pressed={state.reportCategory === category}
                  onClick={() => { void store.openRun(state.runId, { category, decision: state.reportFilter }) }}>
                  {t(category)}
                </Button>)}
              </div> : null}
            </div>

            {reportRegion.error ? <div role="alert" className="afp-notice afp-row">
              <span>{t('regionReadFailed')}</span>
              <Button variant="ghost" size="sm" className="afp-pill-btn" onClick={() => { void store.openRun(state.runId, { category: state.reportCategory, decision: state.reportFilter }) }}>{t('retry')}</Button>
            </div> : null}

            <div id={resultsPanelId} role="tabpanel" aria-labelledby={`${statusTabsId}-${state.reportFilter}`} aria-busy={reportRegion.loading}>
              {reportEmpty && reportRegion.loading && reportRegion.loadMode === 'filter'
                ? <ul className="afp-results-grid" aria-hidden="true">{Array.from({ length: 6 }, (_, index) => <gallery.PhotoSkeleton key={index} imageOnly />)}</ul>
                : reportEmpty ? <div className="afp-empty" role="status">
                  <span className="afp-empty-icon" aria-hidden="true">{ui.IconSearchOutlineRegular ? <ui.IconSearchOutlineRegular size={20} /> : null}</span>
                  <p>{t(noReviewed ? 'noReviewedItems' : 'reportNoMatches')}</p>
                  {noReviewed ? <small>{t('reportEmptyHelp')}</small> : null}
                </div>
                : <gallery.ReportGallery
                  items={reportItems}
                  selectedPhotos={state.selectedPhotos}
                  {...(inspecting?.id !== undefined ? { inspectedId: inspecting.id } : {})}
                  onInspect={photo => { setInspectorOpen(true); void store.openPhoto(photo) }}
                />}
              {!reportEmpty && reportRegion.data?.hasMore ? <div className="afp-load-row">
                <Button variant="outline" disabled={reportRegion.loading} onClick={() => { void store.openRun(state.runId, { category: state.reportCategory, decision: state.reportFilter, more: true }) }}>
                  {reportRegion.loading ? <StateDot state="ongoing" size={14} /> : null}
                  {t('loadMore')}
                </Button>
              </div> : null}
            </div>
          </section> : state.runId && (reportRegion.loading || reportRegion.error) ? <section className="afp-stack" aria-busy={reportRegion.loading}>
            {reportRegion.loading ? <div className="afp-empty" role="status" aria-label={t('loading')}><StateDot state="ongoing" /></div>
              : <div className="afp-notice afp-row" role="alert">
                <span>{t('regionReadFailed')}</span>
                <Button variant="ghost" size="sm" className="afp-pill-btn" onClick={() => { void store.openRun(state.runId, { category: state.reportCategory, decision: state.reportFilter }) }}>{t('retry')}</Button>
              </div>}
          </section> : <div className="afp-empty">
            <span className="afp-empty-icon" aria-hidden="true">{ui.IconFlatListOutlineRegular ? <ui.IconFlatListOutlineRegular size={20} /> : null}</span>
            <p>{t('tasksEmptyHint')}</p>
          </div>}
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
        {...(inspectorMode === 'runs'
          ? { title: t('runHistory') }
          : {
            ariaLabel: t(inspectorMode === 'detail' ? 'photoDetails' : 'selectionList'),
            backLabel: t('backToReports'),
            onBack: () => { store.closePhoto(); store.set({ selectionOpen: false }) },
          })}
        headerActions={inspectorHeaderActions}
        onClose={() => setInspectorOpen(false)}
        t={t}>
        {inspectorMode === 'detail' && inspecting ? <gallery.DetailContent
          photo={inspecting}
          report
          loading={state.regions.detail.loading}
          error={state.regions.detail.error}
        /> : inspectorMode === 'selection' ? <gallery.SelectionContent
          photos={selectedPhotos}
          onOpen={photo => { void store.openPhoto(photo) }}
          onAddFavorites={() => store.openAddFavorites()}
          canAddFavorites={canAddFavorites}
        /> : <div className="afp-stack">
          {runsRegion.error ? <div className="afp-notice afp-row" role="alert">
            <span>{t('regionReadFailed')}</span>
            <Button variant="ghost" size="sm" className="afp-pill-btn" onClick={() => { void store.loadHistory('runs') }}>{t('retry')}</Button>
          </div> : null}
          {batchManageMode ? <div className="afp-session-batch-bar" role="status">
            <Button size="sm" variant="ghost" className="afp-pill-btn" disabled={state.busy || !runs.length} onClick={() => {
              if (selectedRuns.length === runs.length) store.set({ selectedRuns: [] })
              else store.selectLoadedRuns()
            }}>{t(selectedRuns.length === runs.length ? 'clearReportSelection' : 'selectLoadedReports')}</Button>
            <div className="afp-row">
              {selectedRuns.some(canPauseRun) ? <Button size="sm" variant="outline" className="afp-pill-btn" disabled={state.busy} onClick={() => requestRunAction('pause-run', selectedRuns)}>{t('pauseReport')}</Button> : null}
              <Button size="sm" variant="outline" className="afp-pill-btn" disabled={state.busy || !selectedRuns.some(canDeleteRun)} onClick={() => requestRunAction('delete-run', selectedRuns)}>{t('deleteReport')}</Button>
            </div>
          </div> : null}
          {state.runActionResult ? <p className="afp-muted" role="status">
            {t('reportsActionResult')
              .replace('{done}', String(state.runActionResult.outcomes.filter(row => row.ok).length))
              .replace('{failed}', String(state.runActionResult.outcomes.filter(row => !row.ok).length))}
          </p> : null}
          {!runs.length && runsRegion.loading ? <div className="afp-empty afp-empty-compact" role="status" aria-label={t('loading')}><StateDot state="ongoing" /></div> : null}
          {!runs.length && !runsRegion.loading && !runsRegion.error ? <div className="afp-session-empty">
            <span className="afp-empty-icon" aria-hidden="true">{ui.IconFlatListOutlineRegular ? <ui.IconFlatListOutlineRegular size={18} /> : null}</span>
            <p>{t('noRunHistory')}</p>
          </div> : null}
          {runs.length > 0 ? <ul className="afp-session-list" aria-label={t('runHistory')} aria-busy={manualReload}>
            {runs.map(item => {
              const isSelected = selectedRuns.includes(item.id)
              const isActive = item.id === state.runId
              const title = (item.run?.categories ?? []).map(row => t(row.category)).join(' · ') || item.id.slice(0, 8)
              const counts = (item.run?.categories ?? []).map(row => `${t('filter_kept')} ${row.kept}/${row.target}`).join(' · ')
              const pauseAllowed = canPauseRun(item.id)
              const deleteAllowed = canDeleteRun(item.id)
              return <li key={item.id} className="afp-session-item" data-active={isActive || undefined} data-selected={isSelected || undefined}>
                <div className="afp-session-row">
                  {batchManageMode ? <span className="afp-session-check">
                    <Checkbox
                      checked={isSelected}
                      disabled={manualReload || state.busy}
                      label=""
                      aria-label={`${t('selectReport')} · ${item.id.slice(0, 8)}`}
                      onChange={() => store.toggleRun(item.id)}
                    />
                  </span> : null}
                  <button
                    type="button"
                    className="afp-session-open"
                    disabled={manualReload}
                    aria-pressed={isActive}
                    onClick={() => { void store.openRun(item.id) }}>
                    <span className="afp-session-head">
                      <StateDot state={RUN_DOT_STATES[item.status] ?? 'idle'} />
                      <span className="afp-session-title">{title}</span>
                      <span className="afp-session-state">{t(`runStatus_${item.status}`)}</span>
                    </span>
                    <span className="afp-session-counts">{counts}</span>
                    <time className="afp-session-time">{item.createdAt ? new Date(item.createdAt).toLocaleString() : t('dateUnknown')}</time>
                  </button>
                </div>
                <footer className="afp-session-footer">
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={manualReload}
                    onClick={() => { void store.openRun(item.id); setDiagnosticsOpen(true) }}>
                    {t('diagnosticsTitle')}
                  </Button>
                  {pauseAllowed ? <Button
                    size="sm"
                    variant="ghost"
                    className="afp-session-action"
                    disabled={state.busy}
                    onClick={() => requestRunAction('pause-run', [item.id])}>
                    {t('pauseReport')}
                  </Button> : <Button
                    size="sm"
                    variant="ghost"
                    className="afp-session-action"
                    disabled={state.busy || !deleteAllowed}
                    onClick={() => requestRunAction('delete-run', [item.id])}>
                    {t('deleteReport')}
                  </Button>}
                </footer>
              </li>
            })}
          </ul> : null}
          {runsRegion.data?.hasMore ? <Button variant="outline" size="sm" className="afp-pill-btn" disabled={runsRegion.loading} onClick={() => { void store.loadHistory('runs', { more: true }) }}>{t('loadMore')}</Button> : null}
        </div>}
      </InspectorPane>

      <HeroModal
        open={Boolean(state.runAction)}
        title={state.runAction ? t(state.runAction.operation === 'pause-run' ? 'pauseReport' : 'deleteReport') : ''}
        closeLabel={t('close')}
        closeDisabled={state.busy}
        icon={ui.IconFlatListOutlineRegular ? <ui.IconFlatListOutlineRegular size={20} /> : undefined}
        onClose={() => { if (!state.busy) store.set({ runAction: null }) }}
        className="afp-run-action-modal"
        footer={state.runAction ? <div className="afp-dialog-footer">
          <Button variant="outline" disabled={state.busy} onClick={() => store.set({ runAction: null })}>{t('cancel')}</Button>
          <Button variant="primary" disabled={state.busy} onClick={() => { void store.manageRuns(state.runAction!.operation, state.runAction!.ids) }}>{t('confirmLocalAction')}</Button>
        </div> : undefined}>
        {state.runAction ? <div className="afp-stack">
          <p>{t(state.runAction.operation === 'pause-run' ? 'pauseReportsHint' : 'deleteReportsHint').replace('{count}', String(state.runAction.ids.length))}</p>
          {state.runAction.skipped ? <p className="afp-muted">{t('reportsSkipped').replace('{count}', String(state.runAction.skipped))}</p> : null}
        </div> : null}
      </HeroModal>

      <HeroModal
        open={Boolean(diagnosticsOpen && state.runId)}
        title={t('diagnosticsTitle')}
        description={state.runId ? `${t('diagnosticsRun')}: ${state.runId}` : undefined}
        closeLabel={t('close')}
        icon={ui.IconCodeOutlineRegular ? <ui.IconCodeOutlineRegular size={20} /> : undefined}
        onClose={() => setDiagnosticsOpen(false)}
        className="afp-diagnostics-modal">
        {state.runId ? <DiagnosticsPanel runId={state.runId} initiallyOpen standalone /> : null}
      </HeroModal>
    </div>
  }

  return { TasksPage, LiveTasks, BindingDialog }
}
