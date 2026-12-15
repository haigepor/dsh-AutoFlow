/** @jsxRuntime classic */
/** @jsx React.createElement */
/** @jsxFrag React.Fragment */
/** Human-confirmed cleanup retains every committed original, derivative and hidden historical reference. */
import * as z from 'zod'
import type { sharedPreviewLoader } from './preview-loader.ts'
import { createReferencePreview } from './reference-preview.tsx'
import { imageStorageViewSchema, imageStorageCleanedSchema, imageStorageCatalogSchema, type ImageStorageCatalog, type ImageStorageView } from '../shared/image-storage.ts'
import type { DirectCropInvoke } from './direct-crop.tsx'
import type { WorkbenchProps } from './workbench.tsx'
import type { ConfigurationView } from './contract.ts'
import type { WorkbenchText } from './workbench-locale.ts'

const failureSchema = z.object({ code: z.string(), stage: z.string() })
const directoryReply = z.union([z.strictObject({ directory: z.string() }), z.strictObject({ cancelled: z.literal(true) })])
const gibibyte = 1024 ** 3
const size = (bytes: number) => bytes >= gibibyte ? `${(bytes / gibibyte).toFixed(3)} GiB` : `${(bytes / 1024 ** 2).toFixed(2)} MiB`
const cachedStorageViews = new Map<string, ImageStorageView>()

interface ImageStorageSurfaceProps {
  invoke: DirectCropInvoke
  actions: WorkbenchProps['actions']
  configuration: ConfigurationView
  t: WorkbenchText
  onChanged(): void
  onClose?: () => void
}

function createImageStorageSurface(React: typeof import('react'), ui: typeof import('@deepseek-ai/dsh-client-ui-primitives/client'), loadPreview: typeof sharedPreviewLoader.load, mode: 'modal' | 'inline') {
  const ReferencePreview = createReferencePreview(React, ui, loadPreview)
  const imageUrl = (id: string, thumbnail = false) => new URL(`api/visual-curator/resource?${new URLSearchParams({ storageFileId: id, ...(thumbnail ? { preview: 'thumbnail' } : {}) })}`, document.baseURI).href
  return function ImageStorageSurface({ invoke, actions, configuration, t, onClose, onChanged }: ImageStorageSurfaceProps) {
    const initialView = cachedStorageViews.get(configuration.ownerScopeId) ?? null
    const [view, setView] = React.useState<ImageStorageView | null>(initialView), [busy, setBusy] = React.useState<'read' | 'clean' | 'save' | 'pick' | 'move' | 'files' | 'delete' | null>(initialView ? null : 'read')
    const [catalog, setCatalog] = React.useState<ImageStorageCatalog | null>(null)
    const [filesOpen, setFilesOpen] = React.useState(false), [allSelected, setAllSelected] = React.useState(false)
    const [selected, setSelected] = React.useState<Map<string, ImageStorageCatalog['items'][number]>>(new Map())
    const [deleteMode, setDeleteMode] = React.useState<'selected' | 'all' | null>(null)
    const [deleteStep, setDeleteStep] = React.useState(1), [deleteText, setDeleteText] = React.useState('')
    const [destination, setDestination] = React.useState('')
    const migrationRequest = React.useRef<{ operationId: string; directory: string; sourceDirectory: string; confirm: true } | undefined>(undefined)
    const [error, setError] = React.useState(''), [notice, setNotice] = React.useState(''), [limit, setLimit] = React.useState(() => initialView ? String(initialView.limitBytes / gibibyte) : ''), [confirming, setConfirming] = React.useState(false)
    const updateView = (next: ImageStorageView) => { cachedStorageViews.set(configuration.ownerScopeId, next); setView(next) }
    const lifetime = React.useRef(new AbortController()), id = React.useId()
    const failureText = (failure: unknown, fallback: 'imageStorageReadError' | 'imageStorageCleanError' | 'imageStorageSaveError' | 'imageStorageMoveError') => {
      const parsed = failureSchema.safeParse(failure)
      if (parsed.success && parsed.data.stage === 'storage-migration') {
        if (parsed.data.code === 'storage-directory-not-empty' || parsed.data.code === 'owner-denied') return t('imageStorageDirectoryOwned')
        if (parsed.data.code === 'storage-directory-overlap') return t('imageStorageDirectoryOverlap')
        if (parsed.data.code === 'storage-space-insufficient') return t('imageStorageDirectorySpace')
        if (parsed.data.code === 'storage-checksum-mismatch') return t('imageStorageDirectoryChecksum')
        if (parsed.data.code === 'reference-unavailable') return t('imageStorageDirectoryUnavailable')
        if (parsed.data.code === 'constraint-conflict') return t('imageStorageMovingBusy')
      }
      return t(parsed.success && parsed.data.code === 'revision-conflict' ? 'imageStorageChanged' : parsed.success && parsed.data.stage === 'image-storage' && parsed.data.code === 'constraint-conflict' ? 'imageStorageBusy' : fallback)
    }
    const refresh = async (signal: AbortSignal, preserveNotice = false, options?: { silent?: boolean; force?: boolean }) => {
      if (!options?.silent) setBusy('read')
      setError(''); if (!preserveNotice) setNotice(''); setConfirming(false)
      try {
        const next = imageStorageViewSchema.parse(await invoke('image-storage-read', options?.force ? { refresh: true } : {}, signal))
        if (!signal.aborted) { updateView(next); setLimit(String(next.limitBytes / gibibyte)) }
      } catch (failure) { if (!signal.aborted) setError(failureText(failure, 'imageStorageReadError')) }
      finally { if (!signal.aborted && !options?.silent) setBusy(null) }
    }
    React.useEffect(() => {
      const controller = new AbortController(); lifetime.current = controller
      void refresh(controller.signal, false, { silent: initialView !== null })
      return () => controller.abort()
    }, [])
    const migration = view?.migration, moving = migration?.status === 'running', unresolved = moving || migration?.status === 'blocked'
    React.useEffect(() => {
      if (!moving) return
      const controller = new AbortController()
      let timer: ReturnType<typeof setTimeout>
      const poll = async () => {
        try {
          const next = imageStorageViewSchema.parse(await invoke('image-storage-read', {}, controller.signal))
          if (controller.signal.aborted) return
          updateView(next); setError('')
          if (next.migration?.status !== 'running') { onChanged(); return }
        } catch (failure) { if (!controller.signal.aborted) setError(failureText(failure, 'imageStorageReadError')) }
        if (!controller.signal.aborted) timer = setTimeout(() => { void poll() }, configuration.limits.pollIntervalMs)
      }
      timer = setTimeout(() => { void poll() }, configuration.limits.pollIntervalMs)
      return () => { controller.abort(); clearTimeout(timer) }
    }, [moving, configuration.limits.pollIntervalMs])
    const pickDirectory = async () => {
      setBusy('pick'); setError('')
      const signal = lifetime.current.signal
      try {
        const result = directoryReply.parse(await invoke('image-storage-directory-pick', { title: t('imageStorageChooseDirectory') }, signal))
        if (!signal.aborted && 'directory' in result) { setDestination(result.directory); migrationRequest.current = undefined }
      } catch (failure) { if (!signal.aborted) setError(failureText(failure, 'imageStorageMoveError')) }
      finally { if (!signal.aborted) setBusy(null) }
    }
    const move = async (resume: boolean) => {
      if (!view) return
      const signal = lifetime.current.signal
      setBusy('move'); setError(''); setNotice(''); setConfirming(false)
      try {
        if (resume && migration) await invoke('image-storage-migration-resume', { id: migration.id }, signal)
        else {
          const request = migrationRequest.current ?? { operationId: crypto.randomUUID(), sourceDirectory: view.directory, directory: destination, confirm: true }
          migrationRequest.current = request
          await invoke('image-storage-migrate', request, signal)
        }
        if (!signal.aborted) { setDestination(''); await refresh(signal); onChanged() }
      } catch (failure) { if (!signal.aborted) setError(failureText(failure, 'imageStorageMoveError')) }
      finally { if (!signal.aborted) setBusy(null) }
    }
    const clean = async () => {
      if (!view) return
      const signal = lifetime.current.signal
      setBusy('clean'); setError(''); setNotice('')
      try {
        const next = imageStorageCleanedSchema.parse(await invoke('image-storage-clean', { revision: view.revision, confirm: true }, signal))
        if (!signal.aborted) { updateView(next); setConfirming(false); setNotice(t('imageStorageCleaned').replace('{count}', String(next.freedFiles)).replace('{size}', size(next.freedBytes))); onChanged() }
      } catch (failure) { if (!signal.aborted) { setError(failureText(failure, 'imageStorageCleanError')); setConfirming(false) } }
      finally { if (!signal.aborted) setBusy(null) }
    }
    const loadFiles = async (offset = 0) => {
      setBusy('files'); setError('')
      try {
        const next = imageStorageCatalogSchema.parse(await invoke('image-storage-files', { offset }, lifetime.current.signal))
        if (!lifetime.current.signal.aborted) {
          if (catalog && catalog.revision !== next.revision) { setSelected(new Map()); setAllSelected(false) }
          setCatalog(next)
        }
      } catch (failure) { if (!lifetime.current.signal.aborted) setError(failureText(failure, 'imageStorageReadError')) }
      finally { if (!lifetime.current.signal.aborted) setBusy(null) }
    }
    const removeImages = async () => {
      if (!catalog || !deleteMode) return
      setBusy('delete'); setError('')
      try {
        const next = imageStorageCleanedSchema.parse(await invoke('image-storage-delete', { revision: catalog.revision, confirm: true, confirmation: 'DELETE', ...(deleteMode === 'all' ? { all: true } : allSelected ? { all: true, excludeIds: [...selected.keys()] } : { ids: [...selected.keys()] }) }, lifetime.current.signal))
        if (lifetime.current.signal.aborted) return
        updateView(next); setSelected(new Map()); setAllSelected(false); setCatalog(null); setDeleteMode(null)
        await loadFiles()
        setNotice(t('imageStorageCleaned').replace('{count}', String(next.freedFiles)).replace('{size}', size(next.freedBytes))); onChanged()
      } catch (failure) { if (!lifetime.current.signal.aborted) { setError(failureText(failure, 'imageStorageCleanError')); setDeleteMode(null) } }
      finally { if (!lifetime.current.signal.aborted) setBusy(null) }
    }
    const askDelete = (mode: 'selected' | 'all') => { setDeleteMode(mode); setDeleteStep(1); setDeleteText('') }
    const openFileManager = () => {
      setFilesOpen(true)
      void loadFiles()
      if (view && !view.cleanupAllowed) {
        void refresh(lifetime.current.signal, true, { silent: true })
      }
    }
    const clearAllDisabledReason = !view?.cleanupAllowed ? t('imageStorageBusy') : undefined
    const selection = { count: selected.size, bytes: [...selected.values()].reduce((sum, file) => sum + file.bytes, 0), originals: [...selected.values()].filter(file => file.original).length, passed: [...selected.values()].filter(file => file.passed).length }
    const selectedImpact = allSelected && catalog ? { count: catalog.total - selection.count, bytes: catalog.totals.bytes - selection.bytes, originals: catalog.totals.originals - selection.originals, passed: catalog.totals.passed - selection.passed } : selection
    const deleting = deleteMode === 'all' && catalog ? { count: catalog.total, ...catalog.totals } : selectedImpact
    const isSelected = (file: ImageStorageCatalog['items'][number]) => allSelected !== selected.has(file.id)
    const selectFiles = (files: ImageStorageCatalog['items'], checked: boolean) => setSelected(current => {
      const next = new Map(current)
      for (const file of files) { if (checked !== allSelected) next.set(file.id, file); if (checked === allSelected) next.delete(file.id) }
      return next
    })
    const nextLimit = Math.round(Number(limit) * gibibyte)
    const canSaveLimit = Boolean(view) && busy === null && !confirming && !unresolved && Number.isSafeInteger(nextLimit) && nextLimit > 0 && nextLimit >= (view?.usedBytes ?? 0) && nextLimit !== view?.limitBytes
    const saveLimit = async () => {
      if (!canSaveLimit) return
      const signal = lifetime.current.signal
      setBusy('save'); setError(''); setNotice('')
      try {
        await actions.saveConfiguration({ revision: configuration.revision, source: {}, vision: {}, limits: { maxStorageBytes: nextLimit } })
        if (!signal.aborted) {
          onChanged()
          if (mode === 'modal' && onClose) onClose()
          else {
            setNotice(t('imageStorageLimitSaved').replace('{size}', size(nextLimit)))
            await refresh(signal, true)
          }
        }
      } catch (failure) { if (!signal.aborted) setError(failureText(failure, 'imageStorageSaveError')) }
      finally { if (!signal.aborted) setBusy(null) }
    }
    const usagePercent = view ? Math.min(100, Math.round(view.usedBytes / Math.max(1, view.limitBytes) * 100)) : 0
    const usageTone = usagePercent >= 95 ? 'danger' : usagePercent >= 80 ? 'warning' : 'success'
    const transferSection = migration && migration.status !== 'completed' && !destination ? <section className="vc-image-storage-transfer" role="status" data-status={migration.status}>
      <div className="vc-image-storage-directory-heading"><strong>{t(migration.status === 'running' ? migration.phase === 'preparing' ? 'imageStorageMovePreparing' : migration.phase === 'copying' ? 'imageStorageMoveCopying' : migration.phase === 'verifying' ? 'imageStorageMoveVerifying' : 'imageStorageMoveRemoving' : migration.status === 'interrupted' ? 'imageStorageMoveInterrupted' : migration.phase === 'preparing' && !migration.totalFiles ? 'imageStorageMoveNotStarted' : 'imageStorageMoveFailed')}</strong>{moving && <span className="vc-image-storage-transfer-status">{migration.totalBytes > 0 && t('imageStorageMoveOverall').replace('{percent}', String(Math.min(100, Math.round((migration.copiedBytes + migration.verifiedBytes + migration.removedBytes) / (migration.totalBytes * 3) * 100))))}<ui.StateDot state="ongoing" /></span>}</div>
      <div className="vc-image-storage-transfer-target"><span>{t('imageStorageDestination')}</span><code className="vc-image-storage-path">{migration.targetDirectory}</code></div>
      {moving && migration.phase === 'preparing' ? <progress className="vc-image-storage-meter" aria-label={t('imageStorageMoveProgress')} /> : migration.totalFiles > 0 && <progress className="vc-image-storage-meter" max={Math.max(1, migration.totalBytes * 3)} value={migration.copiedBytes + migration.verifiedBytes + migration.removedBytes} aria-label={t('imageStorageMoveProgress')} />}
      {migration.totalFiles > 0 && <span className="vc-image-storage-transfer-counts">{t('imageStorageMoveCounts').replace('{done}', String(migration.phase === 'removing-source' ? migration.removedFiles : migration.phase === 'verifying' ? migration.verifiedFiles : migration.copiedFiles)).replace('{total}', String(migration.totalFiles))} · {size(migration.totalBytes)}</span>}
      {migration.missingFiles !== undefined && migration.missingFiles > 0 && <p className="vc-image-storage-transfer-warning">{t('imageStorageMoveMissing').replace('{count}', String(migration.missingFiles))}</p>}
      {moving && <p>{t('imageStorageMoveBackground')}</p>}
      {!moving && <p className="vc-image-storage-transfer-error">{migration.errorCode ? failureText({ code: migration.errorCode, stage: 'storage-migration' }, 'imageStorageMoveError') : t('imageStorageMoveError')}</p>}
      {migration.errorCode && !moving && <details className="vc-image-storage-details"><summary>{t('imageStorageMoveDetails')}</summary><code>{migration.errorCode}</code></details>}
    </section> : null
    const usageSection = view ? <section className="vc-image-storage-usage" aria-label={t('imageStorageUsed')}>
      <div className="vc-image-storage-usage-heading"><span>{t('imageStorageUsed')}</span><span>{t('imageStoragePercent').replace('{percent}', String(usagePercent))}</span></div>
      <div className="vc-image-storage-total"><strong>{size(view.usedBytes)}</strong><span>/ {size(view.limitBytes)}</span></div>
      <progress className="vc-image-storage-meter" value={view.usedBytes} max={Math.max(view.usedBytes, view.limitBytes)} aria-label={t('imageStorageUsed')} />
      <p className="vc-image-storage-remaining">{t('imageStorageRemaining')} <span>{size(Math.max(0, view.limitBytes - view.usedBytes))}</span></p>
      <dl className="vc-image-storage-metrics"><div><dt>{t('imageStorageRetained')}</dt><dd>{size(view.retainedBytes)}</dd></div><div><dt>{t('imageStorageReclaimable')}</dt><dd>{size(view.reclaimableBytes)}</dd><small>{t('imageStorageFiles').replace('{count}', String(view.reclaimableFiles))}</small></div></dl>
    </section> : null
    const secondaryModals = <>
      {filesOpen && <ui.Modal open title={t('imageStorageManageFiles')} closeLabel={t('close')} onClose={() => { if (busy !== 'delete') setFilesOpen(false) }} className="vc-dialog vc-image-storage-manager" contentClassName="vc-image-storage-manager-content" footer={<div className="vc-image-storage-actions"><span className="vc-image-storage-footer-summary" role="status">{t('imageStorageSelectedCount').replace('{count}', String(selectedImpact.count))} · {size(selectedImpact.bytes)}</span><div><ui.Button variant="outline" onClick={() => setFilesOpen(false)}>{t('close')}</ui.Button><ui.Button variant="outline" className="vc-image-storage-delete" disabled={busy !== null || !view?.cleanupAllowed || !selectedImpact.count} onClick={() => askDelete('selected')}>{t('imageStorageDeleteSelected')}</ui.Button></div></div>}>
        <div className="vc-image-storage-manager-toolbar"><div><ui.Button size="sm" variant="outline" disabled={busy !== null || !catalog?.total} onClick={() => { setAllSelected(true); setSelected(new Map()) }}>{t('imageStorageSelectAll')}</ui.Button><ui.Button size="sm" variant="ghost" disabled={busy !== null || !selectedImpact.count} onClick={() => { setAllSelected(false); setSelected(new Map()) }}>{t('imageStorageClearSelection')}</ui.Button></div><ui.Button size="sm" variant="outline" className="vc-image-storage-delete" disabled={busy !== null || !view?.cleanupAllowed || !catalog?.total} title={clearAllDisabledReason} onClick={() => askDelete('all')}>{t('imageStorageClearAll')}</ui.Button></div>
        {catalog && <><div className="vc-image-storage-list-heading"><ui.Checkbox label={t('imageStorageSelectPage')} checked={catalog.items.length > 0 && catalog.items.every(isSelected)} disabled={busy !== null || !catalog.items.length} onChange={checked => selectFiles(catalog.items, checked)} /><span>{t('imageStorageFileCount').replace('{count}', String(catalog.total))} · {size(catalog.totals.bytes)}</span></div><div className="vc-image-storage-file-list" aria-busy={busy === 'files'}>{busy === 'files' ? <div className="vc-image-storage-skeleton" aria-label={t('imageStorageLoading')}>{[0, 1, 2].map(key => <div key={key} />)}</div> : catalog.items.map(file => <div key={file.id} className="vc-image-storage-file-row" data-selected={isSelected(file)}><ui.Checkbox label={`${t('gallerySelectPhoto')} · ${file.name}`} className="vc-image-storage-checkbox" checked={isSelected(file)} disabled={busy !== null} onChange={checked => selectFiles([file], checked)} /><div className="vc-image-storage-thumb"><ReferencePreview src={imageUrl(file.id, true)} href={imageUrl(file.id)} alt={file.name} width={96} height={72} refreshKey={0} t={t} /></div><div className="vc-image-storage-file-copy"><span className="vc-image-storage-file-name" title={file.name}>{file.name}</span><div className="vc-image-storage-file-meta"><ui.Tag tone={file.original ? 'info' : file.passed ? 'success' : 'neutral'}>{file.original ? t('imageStorageOriginalFile') : file.passed ? t('imageStoragePassedFile') : t('imageStorageDerivedFile')}</ui.Tag><code title={file.id}>{file.id.slice(0, 12)}</code></div></div><span className="vc-image-storage-file-size">{size(file.bytes)}</span></div>)}</div><div className="vc-image-storage-pager"><ui.Button size="sm" variant="ghost" disabled={busy !== null || catalog.offset === 0} onClick={() => { void loadFiles(Math.max(0, catalog.offset - configuration.limits.pageSize)) }}>{t('imageStoragePrevious')}</ui.Button><span>{catalog.total ? catalog.offset + 1 : 0}–{catalog.offset + catalog.items.length} / {catalog.total}</span><ui.Button size="sm" variant="ghost" disabled={busy !== null || catalog.offset + catalog.items.length >= catalog.total} onClick={() => { void loadFiles(catalog.offset + catalog.items.length) }}>{t('imageStorageNext')}</ui.Button></div></>}
        {!catalog && busy === 'files' && <div className="vc-image-storage-skeleton" role="status" aria-label={t('imageStorageLoading')}>{[0, 1, 2].map(key => <div key={key} />)}</div>}
        {error && <p className="vc-notice" role="alert">{error}</p>}{notice && <p role="status">{notice}</p>}
      </ui.Modal>}
      {deleteMode && <ui.Modal open title={t(deleteMode === 'all' ? 'imageStorageClearAll' : 'imageStorageDeleteSelected')} closeLabel={t('close')} onClose={() => { if (busy !== 'delete') setDeleteMode(null) }} className="vc-dialog vc-image-storage-confirm-dialog" footer={<div className="vc-image-storage-actions"><ui.Button variant="outline" disabled={busy === 'delete'} onClick={() => setDeleteMode(null)}>{t('cancel')}</ui.Button><ui.Button variant="outline" className="vc-image-storage-delete" disabled={busy !== null || deleteStep === 2 && deleteText !== 'DELETE'} onClick={() => { if (deleteStep === 1) setDeleteStep(2); if (deleteStep === 2) void removeImages() }}>{t(deleteStep === 1 ? 'imageStorageSecondConfirm' : 'imageStorageDeleteFinal')}</ui.Button></div>}>
        <p>{t('imageStorageDeleteImpact').replace('{count}', String(deleting.count)).replace('{size}', size(deleting.bytes)).replace('{originals}', String(deleting.originals)).replace('{passed}', String(deleting.passed))}</p><p>{t('imageStorageDeleteHistory')}</p>{deleteStep === 2 && <label className="vc-image-storage-limit-heading"><span>{t('imageStorageTypeDelete')}</span><ui.Input value={deleteText} disabled={busy !== null} onChange={event => setDeleteText(event.currentTarget.value)} autoComplete="off" /></label>}
      </ui.Modal>}
    </>

    if (mode === 'inline') {
      return <div className="vc-image-storage-panel">
        {view ? <div className="vc-image-settings-grid">
          <section className="vc-settings-card vc-image-storage-card" aria-labelledby={`${id}-usage-heading`}>
            <div className="vc-settings-heading">
              <div><h3 id={`${id}-usage-heading`}>{t('imageStorageTitle')}</h3><p>{t('imageStorageHint')}</p></div>
              <ui.Tag tone={usageTone}>{t('imageStoragePercent').replace('{percent}', String(usagePercent))}</ui.Tag>
            </div>
            {usageSection}
            <form className="vc-image-storage-limit-inline" onSubmit={event => { event.preventDefault(); void saveLimit() }}>
              <div className="vc-image-storage-limit-heading"><label htmlFor={id}>{t('imageStorageLimit')}</label><p>{t('imageStorageLimitHint')}</p></div>
              <div className="vc-image-storage-limit-controls">
                <div className="vc-image-storage-input"><ui.Input id={id} type="number" min="0" step="any" value={limit} disabled={busy !== null || confirming || unresolved} onChange={event => setLimit(event.currentTarget.value)} /><span>GiB</span></div>
                <ui.Button type="submit" variant="outline" disabled={!canSaveLimit} aria-busy={busy === 'save'}>{busy === 'save' && <ui.StateDot state="ongoing" />}{t('imageStorageSaveLimit')}</ui.Button>
              </div>
            </form>
            {!view.cleanupAllowed && !unresolved && <p className="vc-notice" role="status">{t('imageStorageBusy')}</p>}
            {!view.reclaimableFiles && <p className="vc-image-storage-empty">{t('imageStorageNothingToClean')}</p>}
            {confirming && <div className="vc-image-storage-confirm" role="alert">{t('imageStorageConfirmHint').replace('{count}', String(view.reclaimableFiles)).replace('{size}', size(view.reclaimableBytes))}</div>}
            {notice && <p className="vc-image-storage-result" role="status">{notice}</p>}
            {error && <p className="vc-notice" role="alert">{error}</p>}
            <footer className="vc-settings-card-footer vc-image-storage-card-footer">
              <div className="vc-image-storage-card-footer-start">
                <ui.Button type="button" variant="ghost" disabled={busy !== null} onClick={() => { void refresh(lifetime.current.signal, false, { force: true }) }}><ui.IconRefreshOutlineRegular size={14} />{t('refresh')}</ui.Button>
                <ui.Button type="button" variant="outline" disabled={busy !== null || unresolved} onClick={openFileManager}>{t('imageStorageManageFiles')}<ui.IconChevronRightOutlineRegular size={14} /></ui.Button>
              </div>
              <div className="vc-image-storage-card-footer-end">
                {confirming && <ui.Button type="button" variant="outline" disabled={busy !== null} onClick={() => setConfirming(false)}>{t('cancel')}</ui.Button>}
                {!moving && <ui.Button type="button" variant="primary" disabled={busy !== null || !view.cleanupAllowed || !view.reclaimableFiles} onClick={() => { if (confirming) void clean(); else setConfirming(true) }}>{busy === 'clean' && <ui.StateDot state="ongoing" />}{t(confirming ? 'imageStorageConfirmClean' : 'imageStorageClean')}</ui.Button>}
              </div>
            </footer>
          </section>
          <section className="vc-settings-card vc-image-storage-card" aria-labelledby={`${id}-directory-heading`}>
            <div className="vc-settings-heading">
              <div><h3 id={`${id}-directory-heading`}>{t('imageStorageDirectory')}</h3><p>{t('imageStorageDirectoryHint')}</p></div>
            </div>
            {transferSection}
            <div className="vc-image-storage-directory">
              <code className="vc-image-storage-path">{view.directory}</code>
              {destination && <div className="vc-image-storage-confirm"><span>{t('imageStorageDestination')}</span><code className="vc-image-storage-path">{destination}</code><p>{t('imageStorageMoveConfirm')}</p></div>}
            </div>
            <footer className="vc-settings-card-footer vc-image-storage-card-footer">
              <div className="vc-image-storage-card-footer-start">
                <ui.Button type="button" variant="outline" disabled={busy !== null || unresolved || !view.cleanupAllowed || confirming} onClick={() => { void pickDirectory() }}>{t('imageStorageChooseDirectory')}</ui.Button>
                {destination && <ui.Button type="button" variant="ghost" disabled={busy !== null} onClick={() => { setDestination(''); migrationRequest.current = undefined }}>{t('cancel')}</ui.Button>}
              </div>
              <div className="vc-image-storage-card-footer-end">
                {destination ? <ui.Button type="button" variant="primary" disabled={busy !== null || unresolved || !view.cleanupAllowed} onClick={() => { void move(false) }}>{t('imageStorageStartMove')}</ui.Button>
                  : migration && migration.status !== 'completed' && !moving ? <ui.Button type="button" variant="primary" disabled={busy !== null} onClick={() => { void move(true) }}>{t('imageStorageResumeMove')}</ui.Button> : null}
              </div>
            </footer>
          </section>
        </div> : <section className="vc-settings-card">
          {busy === 'read'
            ? <div className="vc-image-storage-loading" role="status"><ui.StateDot state="ongoing" />{t('imageStorageLoading')}</div>
            : <div className="vc-image-storage-body">{error && <p className="vc-notice" role="alert">{error}</p>}<div><ui.Button type="button" variant="outline" onClick={() => { void refresh(lifetime.current.signal) }}><ui.IconRefreshOutlineRegular size={14} />{t('refresh')}</ui.Button></div></div>}
        </section>}
        {secondaryModals}
      </div>
    }

    return <ui.Modal open title={t('imageStorageTitle')} closeLabel={t('close')} onClose={onClose ?? (() => {})} className="vc-dialog vc-image-storage-modal" contentClassName="vc-image-storage-content" footer={
      <div className="vc-image-storage-actions">
        <ui.Button variant="ghost" disabled={busy !== null} onClick={() => { void refresh(lifetime.current.signal, false, { force: true }) }}><ui.IconRefreshOutlineRegular size={14} />{t('refresh')}</ui.Button>
        <div>
          <ui.Button variant="outline" onClick={confirming ? () => setConfirming(false) : onClose}>{t(confirming ? 'cancel' : 'close')}</ui.Button>
          {destination ? <ui.Button variant="primary" disabled={busy !== null || unresolved || !view?.cleanupAllowed} onClick={() => { void move(false) }}>{t('imageStorageStartMove')}</ui.Button>
            : migration && migration.status !== 'completed' && !moving ? <ui.Button variant="primary" disabled={busy !== null} onClick={() => { void move(true) }}>{t('imageStorageResumeMove')}</ui.Button>
              : !moving && <ui.Button variant="primary" disabled={busy !== null || !view?.cleanupAllowed || !view.reclaimableFiles || !!error} onClick={() => { if (confirming) void clean(); else setConfirming(true) }}>{busy === 'clean' && <ui.StateDot state="ongoing" />}{t(confirming ? 'imageStorageConfirmClean' : 'imageStorageClean')}</ui.Button>}
        </div>
      </div>
    }>
      <div className="vc-image-storage-body">
        {view ? <>
          {transferSection}
          <section className="vc-image-storage-directory" aria-label={t('imageStorageDirectory')}>
            <div className="vc-image-storage-directory-heading"><strong>{t('imageStorageDirectory')}</strong><ui.Button variant="outline" disabled={busy !== null || unresolved || !view.cleanupAllowed || confirming} onClick={() => { void pickDirectory() }}>{t('imageStorageChooseDirectory')}</ui.Button></div>
            <code className="vc-image-storage-path">{view.directory}</code>
            {!migration && !destination && <p>{t('imageStorageDirectoryHint')}</p>}
            {destination && <div className="vc-image-storage-confirm"><span>{t('imageStorageDestination')}</span><code className="vc-image-storage-path">{destination}</code><p>{t('imageStorageMoveConfirm')}</p></div>}
          </section>
          {usageSection}
          <p className="vc-image-storage-hint">{t('imageStorageHint')}</p>
          {!view.cleanupAllowed && !unresolved && <p className="vc-notice" role="status">{t('imageStorageBusy')}</p>}
          {!view.reclaimableFiles && <p className="vc-image-storage-empty">{t('imageStorageNothingToClean')}</p>}
          {confirming && <div className="vc-image-storage-confirm" role="alert">{t('imageStorageConfirmHint').replace('{count}', String(view.reclaimableFiles)).replace('{size}', size(view.reclaimableBytes))}</div>}
          <details className="vc-image-storage-limit"><summary>{t('imageStorageLimit')}<span>{size(view.limitBytes)}</span></summary><div className="vc-image-storage-limit-body"><div className="vc-image-storage-limit-heading"><label htmlFor={id}>{t('imageStorageLimit')}</label><p>{t('imageStorageLimitHint')}</p></div><div className="vc-image-storage-limit-controls"><div className="vc-image-storage-input"><ui.Input id={id} type="number" min="0" step="any" value={limit} disabled={busy !== null || confirming || unresolved} onChange={event => setLimit(event.currentTarget.value)} /><span>GiB</span></div><ui.Button variant="outline" disabled={!canSaveLimit} onClick={() => { void saveLimit() }}>{t('imageStorageSaveLimit')}</ui.Button></div></div></details>
        </> : busy === 'read' && <div className="vc-image-storage-loading" role="status"><ui.StateDot state="ongoing" />{t('imageStorageLoading')}</div>}
        {view && <div className="vc-image-storage-files"><ui.Button variant="outline" disabled={busy !== null || unresolved} onClick={openFileManager}>{t('imageStorageManageFiles')}<ui.IconChevronRightOutlineRegular size={14} /></ui.Button></div>}
        {secondaryModals}
        {notice && <p className="vc-image-storage-result" role="status">{notice}</p>}
        {error && <p className="vc-notice" role="alert">{error}</p>}
      </div>
    </ui.Modal>
  }
}

/** @param React Shared React instance. @param ui Existing modal and form primitives. @param loadPreview Profile-owned preview loader. @returns Storage management dialog. */
export function createImageStorageDialog(React: typeof import('react'), ui: typeof import('@deepseek-ai/dsh-client-ui-primitives/client'), loadPreview: typeof sharedPreviewLoader.load) {
  return createImageStorageSurface(React, ui, loadPreview, 'modal')
}

/** @param React Shared React instance. @param ui Existing form and card primitives. @param loadPreview Profile-owned preview loader. @returns Inline image storage settings panel. */
export function createImageStoragePanel(React: typeof import('react'), ui: typeof import('@deepseek-ai/dsh-client-ui-primitives/client'), loadPreview: typeof sharedPreviewLoader.load) {
  return createImageStorageSurface(React, ui, loadPreview, 'inline')
}
