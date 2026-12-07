/** @jsxRuntime classic */
/** @jsx React.createElement */
/** Search history includes deleted tasks and the current membership of each image in deduplication. */
import { sourcingHistoryClearSchema, sourcingHistoryListSchema, sourcingHistoryRemoveSchema, type SourcingHistoryEntry, type SourcingSkill } from '../shared/sourcing.ts'
import type { sharedPreviewLoader, PreviewLease } from './preview-loader.ts'
import { createSelectField } from './select-field.tsx'
import type { WorkbenchActions } from './workbench.tsx'
import type { WorkbenchText } from './workbench-locale.ts'

type HistoryList = import('zod').infer<typeof sourcingHistoryListSchema>
const statuses = ['all', 'passed', 'low-clarity', 'blocked', 'style-rejected', 'needs-review', 'pending', 'error'] as const
const statusLabels = { all: 'sourcingAll', passed: 'sourcingPassed', 'low-clarity': 'sourcingLowClarity', blocked: 'sourcingBlocked', 'style-rejected': 'sourcingRejected', 'needs-review': 'sourcingNeedsReview', pending: 'sourcingPending', error: 'sourcingError' } as const
const outcomes = { passed: 'sourcingPassed', rejected: 'sourcingRejected', 'handed-off': 'sourcingHistoryHandedOff', sample: 'sourcingHistorySample' } as const
const membershipLabels = { all: 'sourcingHistoryAllMembership', yes: 'sourcingHistoryInDedup', no: 'sourcingHistoryOutsideDedup' } as const
const statusTone = (status: SourcingHistoryEntry['candidate']['status']): 'success' | 'danger' | 'warning' | 'info' | 'neutral' =>
  status === 'passed' ? 'success' : status === 'blocked' || status === 'error' ? 'danger' : status === 'style-rejected' || status === 'low-clarity' ? 'warning' : status === 'needs-review' ? 'info' : 'neutral'

/** @param React Shared React runtime. @param ui Existing controls. @param loadPreview Owner-scoped preview leases. @returns A paged history dialog. */
export function createSourcingHistory(React: typeof import('react'), ui: typeof import('@deepseek-ai/dsh-client-ui-primitives/client'), loadPreview: typeof sharedPreviewLoader.load) {
  const SelectField = createSelectField(React, ui)
  function HistoryImage({ src }: { src: string | undefined }) {
    const [loaded, setLoaded] = React.useState<{ src: string; lease: PreviewLease }>()
    React.useEffect(() => {
      setLoaded(undefined)
      if (!src) return
      const controller = new AbortController()
      let lease: PreviewLease | undefined
      void loadPreview(src, controller.signal).then(value => {
        if (controller.signal.aborted) { value.release(); return }
        lease = value; setLoaded({ src, lease: value })
      }, error => { /* The row retains its image name when a historical preview is unavailable. */ })
      return () => { controller.abort(); lease?.release() }
    }, [src])
    return loaded && loaded.src === src ? <img src={loaded.lease.url} alt="" decoding="async" /> : null
  }
  function HistoryPreview({ entry, navigation, t, onClose }: { entry: SourcingHistoryEntry; navigation: import('@deepseek-ai/dsh-client-ui-primitives').ImageLightboxNavigation; t: WorkbenchText; onClose(): void }) {
    const src = entry.candidate.reviewImage ?? entry.candidate.preview
    const [loaded, setLoaded] = React.useState<{ src: string; lease: PreviewLease }>()
    const [failure, setFailure] = React.useState(false)
    const [attempt, setAttempt] = React.useState(0)
    React.useEffect(() => {
      setLoaded(undefined)
      if (!src) return
      const controller = new AbortController()
      let lease: PreviewLease | undefined
      setFailure(false)
      void loadPreview(src, controller.signal).then(value => {
        if (controller.signal.aborted) { value.release(); return }
        lease = value; setLoaded({ src, lease: value })
      }, error => { if (!controller.signal.aborted) setFailure(true) })
      return () => { controller.abort(); lease?.release() }
    }, [src, attempt])
    const labels = { loading: t('galleryPreviewLoading'), error: t('galleryPreviewError'), retry: t('retry') }
    if (loaded && loaded.src === src) return <ui.ImageLightbox src={loaded.lease.url} alt={entry.candidate.name} labels={{ dialog: t('sourcingHistoryPreview').replace('{name}', () => entry.candidate.name), close: t('close') }} loadingLabels={labels} navigation={navigation} onClose={onClose} />
    return <ui.Modal open className="vc-sourcing-history-preview vc-sourcing-confirm-modal" title={t('sourcingHistoryPreview').replace('{name}', () => entry.candidate.name)} closeLabel={t('close')} onClose={onClose}>
      <div className="vc-empty" role={failure ? 'alert' : 'status'}><ui.StateDot state={failure ? 'warning' : 'ongoing'} />{failure ? labels.error : labels.loading}{failure && <ui.Button variant="outline" onClick={() => { setFailure(false); setAttempt(value => value + 1) }}>{labels.retry}</ui.Button>}</div>
    </ui.Modal>
  }
  return function SourcingHistoryModal({ invoke, skills, t, onClose }: { invoke: WorkbenchActions['directCrop']; skills: readonly SourcingSkill[]; t: WorkbenchText; onClose(): void }) {
    const [skillId, setSkillId] = React.useState('')
    const [status, setStatus] = React.useState<typeof statuses[number]>('all')
    const [membership, setMembership] = React.useState<keyof typeof membershipLabels>('all')
    const [list, setList] = React.useState<HistoryList>()
    const [loading, setLoading] = React.useState(true)
    const [error, setError] = React.useState<'sourcingHistoryLoadError' | 'sourcingHistoryRemoveError' | 'sourcingHistoryClearError'>()
    const [revision, setRevision] = React.useState(0)
    const [selected, setSelected] = React.useState<ReadonlySet<SourcingHistoryEntry['id']>>(new Set())
    const [confirming, setConfirming] = React.useState<'remove' | 'clear'>()
    const [clearDedup, setClearDedup] = React.useState(false)
    const [removing, setRemoving] = React.useState(false)
    const [previewId, setPreviewId] = React.useState<SourcingHistoryEntry['id']>()
    const mutation = React.useRef<AbortController | null>(null)
    const request = React.useRef<AbortController | null>(null)
    const loadedPages = React.useRef(1)
    const busy = React.useRef(true)
    const sentinel = React.useRef<HTMLDivElement>(null)
    const opener = React.useRef<HTMLButtonElement | null>(null)
    const closePreview = React.useCallback(() => { setPreviewId(undefined); opener.current?.focus({ preventScroll: true }) }, [])
    React.useEffect(() => () => { mutation.current?.abort(); request.current?.abort() }, [])
    const filters = React.useMemo(() => ({ ...(skillId ? { skillId } : {}), ...(status === 'all' ? {} : { status }), ...(membership === 'all' ? {} : { inDedup: membership === 'yes' }) }), [skillId, status, membership])
    React.useEffect(() => {
      const controller = new AbortController()
      request.current?.abort(); request.current = controller; busy.current = true
      const read = async () => {
        try {
          const first = sourcingHistoryListSchema.parse(await invoke('sourcing-history-list', filters, controller.signal))
          if (controller.signal.aborted) return
          let cursor = first.nextCursor, pages = 1
          const entries = [...first.entries], seen = new Set(entries.map(entry => entry.id))
          for (let page = 1; page < loadedPages.current && cursor; page += 1) {
            const next = sourcingHistoryListSchema.parse(await invoke('sourcing-history-list', { ...filters, ...(cursor ? { cursor } : {}) }, controller.signal))
            if (controller.signal.aborted) return
            for (const entry of next.entries) if (!seen.has(entry.id)) { seen.add(entry.id); entries.push(entry) }
            cursor = next.nextCursor; pages += 1
          }
          loadedPages.current = pages
          setList({ ...first, entries, nextCursor: cursor }); setError(undefined)
        } catch (failure) { if (!controller.signal.aborted) setError('sourcingHistoryLoadError') }
        finally { if (!controller.signal.aborted) { busy.current = false; setLoading(false) } }
      }
      void read()
      return () => controller.abort()
    }, [invoke, filters, revision])
    const refresh = React.useCallback(() => { request.current?.abort(); busy.current = true; setLoading(true); setError(undefined); setRevision(value => value + 1) }, [])
    const loadMore = React.useCallback(async () => {
      if (busy.current || removing || error || !list?.nextCursor) return
      const controller = new AbortController()
      request.current?.abort(); request.current = controller; busy.current = true; setLoading(true)
      try {
        const next = sourcingHistoryListSchema.parse(await invoke('sourcing-history-list', { ...filters, cursor: list.nextCursor }, controller.signal))
        if (controller.signal.aborted) return
        const seen = new Set(list.entries.map(entry => entry.id)), entries = [...list.entries]
        for (const entry of next.entries) if (!seen.has(entry.id)) { seen.add(entry.id); entries.push(entry) }
        setList({ ...list, ...next, entries })
        loadedPages.current += 1
      } catch (failure) { if (!controller.signal.aborted) setError('sourcingHistoryLoadError') }
      finally { if (!controller.signal.aborted) { busy.current = false; setLoading(false) } }
    }, [invoke, filters, list, removing, error])
    React.useEffect(() => {
      const target = sentinel.current
      if (!target || !list?.nextCursor || loading || removing || error || confirming || previewId || typeof IntersectionObserver === 'undefined') return
      let root = target.parentElement
      while (root && !/(auto|scroll)/.test(getComputedStyle(root).overflowY)) root = root.parentElement
      let active = true
      const observer = new IntersectionObserver(entries => { if (active && entries.some(entry => entry.isIntersecting)) { active = false; observer.disconnect(); void loadMore() } }, { root, rootMargin: '160px' })
      observer.observe(target)
      return () => { active = false; observer.disconnect() }
    }, [list?.nextCursor, loading, removing, error, confirming, previewId, loadMore])
    function changeFilter(change: () => void) { request.current?.abort(); busy.current = true; loadedPages.current = 1; change(); setList(undefined); setSelected(new Set()); setLoading(true); setError(undefined) }
    const removable = list?.entries.filter(entry => entry.inDedup && entry.dedupOutcome !== 'sample') ?? []
    const ids = removable.filter(entry => selected.has(entry.id)).map(entry => entry.id)
    async function mutate() {
      if (!confirming || !list || mutation.current || (confirming === 'remove' && !ids.length)) return
      const controller = new AbortController(), operation = confirming
      mutation.current = controller; setRemoving(true); setError(undefined); request.current?.abort()
      try {
        if (operation === 'remove') for (let offset = 0; offset < ids.length; offset += list.removeLimit) {
          const batch = ids.slice(offset, offset + list.removeLimit)
          sourcingHistoryRemoveSchema.parse(await invoke('sourcing-history-remove', { ids: batch }, controller.signal))
          if (controller.signal.aborted) return
          const completed = new Set(batch)
          setSelected(previous => new Set([...previous].filter(id => !completed.has(id))))
          setList(previous => previous && { ...previous, entries: previous.entries.map(entry => {
            if (!completed.has(entry.id)) return entry
            const { dedupOutcome: _outcome, ...saved } = entry
            return { ...saved, inDedup: false }
          }) })
        }
        if (operation === 'clear') sourcingHistoryClearSchema.parse(await invoke('sourcing-history-clear', { ...(skillId ? { skillId } : {}), clearDedup }, controller.signal))
        if (controller.signal.aborted) return
        if (operation === 'clear') loadedPages.current = 1
        setConfirming(undefined); setSelected(new Set()); refresh()
      } catch (failure) { if (!controller.signal.aborted) setError(operation === 'clear' ? 'sourcingHistoryClearError' : 'sourcingHistoryRemoveError') }
      finally { if (mutation.current === controller) mutation.current = null; if (!controller.signal.aborted) setRemoving(false) }
    }
    const previewEntries = list?.entries.filter(entry => entry.candidate.reviewImage ?? entry.candidate.preview) ?? []
    const previewIndex = previewEntries.findIndex(entry => entry.id === previewId), previewEntry = previewEntries[previewIndex]
    const previousId = previewEntries[previewIndex - 1]?.id, nextId = previewEntries[previewIndex + 1]?.id
    const previousPreview = React.useCallback(() => { if (previousId) setPreviewId(previousId) }, [previousId])
    const nextPreview = React.useCallback(() => { if (nextId) setPreviewId(nextId) }, [nextId])
    const closeHistory = () => { if (!removing && !previewId && !confirming) onClose() }
    return <React.Fragment>
      <ui.Modal open className="vc-dialog vc-sourcing-history-modal" contentClassName="vc-sourcing-history-content" title={t('sourcingHistory')} closeLabel={t('close')} onClose={closeHistory} footer={<div className="vc-sourcing-history-footer"><span>{t('sourcingSelected').replace('{count}', String(ids.length))}</span><div className="vc-sourcing-history-footer-actions"><ui.Button variant="outline" disabled={loading || removing || !list?.deletedCount} onClick={() => { setClearDedup(false); setError(undefined); setConfirming('clear') }}>{t('sourcingHistoryClearDeleted')}</ui.Button><ui.Button variant={ids.length ? 'primary' : 'outline'} disabled={loading || removing || !ids.length} onClick={() => setConfirming('remove')}>{t('sourcingHistoryRemoveSelected')}</ui.Button><ui.Button variant="outline" disabled={removing || !!previewId} onClick={closeHistory}>{t('close')}</ui.Button></div></div>}>
        <div className="vc-sourcing-history-filters">
          <SelectField label={t('sourcingSkill')} value={skillId} disabled={removing} options={[{ value: '', label: t('sourcingHistoryAllSkills') }, ...skills.map(skill => ({ value: skill.id, label: skill.criteria.name }))]} onChange={value => changeFilter(() => setSkillId(value))} />
          <SelectField label={t('sourcingReviewStatus')} value={status} disabled={removing} options={statuses.map(value => ({ value, label: t(statusLabels[value]) }))} onChange={value => changeFilter(() => setStatus(statuses.find(status => status === value) ?? 'all'))} />
          <SelectField label={t('sourcingHistoryMembership')} value={membership} disabled={removing} options={(Object.keys(membershipLabels) as (keyof typeof membershipLabels)[]).map(value => ({ value, label: t(membershipLabels[value]) }))} onChange={value => changeFilter(() => setMembership(value === 'yes' || value === 'no' ? value : 'all'))} />
          <ui.Button size="sm" variant="ghost" disabled={removing} onClick={refresh}><ui.IconRefreshOutlineRegular size={14} />{t('sourcingHistoryRefresh')}</ui.Button>
        </div>
        <p className="vc-sourcing-history-hint">{t('sourcingHistoryHint')}</p>
        {error && !confirming && <div className="vc-notice vc-sourcing-row" role="alert">{t(error)}<ui.Button size="sm" onClick={refresh}>{t('retry')}</ui.Button></div>}
        {list?.entries.length ? <React.Fragment>
          <div className="vc-sourcing-history-listbar">
            <ui.Checkbox checked={removable.length > 0 && ids.length === removable.length} disabled={loading || removing || !removable.length} onChange={checked => setSelected(checked ? new Set(removable.map(entry => entry.id)) : new Set())} label={t('sourcingHistorySelectPage')} />
          </div>
          <div className="vc-sourcing-history-scroll">
            <ol className="vc-sourcing-history-timeline" aria-label={t('sourcingHistory')} aria-busy={loading}>{list.entries.map(entry => {
              const selectable = entry.inDedup && entry.dedupOutcome !== 'sample'
              const isChecked = selected.has(entry.id)
              return <li key={entry.id} className="vc-sourcing-history-row" data-selected={isChecked} data-selectable={selectable}>
                <ui.Checkbox className="vc-sourcing-history-check" checked={isChecked} disabled={loading || removing || !selectable} onChange={checked => setSelected(previous => { const next = new Set(previous); if (checked) next.add(entry.id); else next.delete(entry.id); return next })} label={t('sourcingSelect').replace('{name}', entry.candidate.name)} />
                {(entry.candidate.reviewImage ?? entry.candidate.preview) ? <button type="button" className="vc-sourcing-history-image" disabled={removing} aria-label={t('sourcingHistoryPreview').replace('{name}', () => entry.candidate.name)} onClick={event => { opener.current = event.currentTarget; event.currentTarget.focus({ preventScroll: true }); setPreviewId(entry.id) }}><HistoryImage src={entry.candidate.preview} /></button> : <span className="vc-sourcing-history-image" aria-hidden="true" />}
                <div className="vc-sourcing-history-main">
                  <div className="vc-sourcing-history-head">
                    <span className="vc-sourcing-history-name" title={entry.candidate.name}>{entry.candidate.name}</span>
                    <time dateTime={entry.createdAt}>{new Date(entry.createdAt).toLocaleString(undefined, { dateStyle: 'short', timeStyle: 'short' })}</time>
                  </div>
                  <span className="vc-sourcing-history-query" title={`${entry.skillName} · ${entry.query}`}>{entry.skillName} · {entry.query}</span>
                  <div className="vc-sourcing-history-tags">
                    <ui.Tag tone={statusTone(entry.candidate.status)}>{t(statusLabels[entry.candidate.status])}</ui.Tag>
                    <ui.Tag tone={entry.inDedup ? 'outline' : 'quiet'}>{t(entry.inDedup ? 'sourcingHistoryInDedup' : 'sourcingHistoryOutsideDedup')}{entry.dedupOutcome ? ` · ${t(outcomes[entry.dedupOutcome])}` : ''}</ui.Tag>
                    {entry.deleted && <ui.Tag tone="quiet">{t('sourcingHistoryDeletedTask')}</ui.Tag>}
                  </div>
                </div>
              </li>
            })}</ol>
            {list?.nextCursor && <div ref={sentinel} className="vc-sourcing-history-more" />}
            {loading && list && <div role="status" className="vc-sourcing-history-more"><ui.StateDot state="ongoing" />{t('sourcingHistoryLoadingMore')}</div>}
            {list?.nextCursor && <div className="vc-sourcing-history-more"><ui.Button size="sm" variant="outline" disabled={loading || removing || !!error} onClick={() => { void loadMore() }}>{t('sourcingExecutionLoadMore')}</ui.Button></div>}
          </div>
        </React.Fragment> : loading ? <div className="vc-empty" role="status" aria-label={t('workbenchLoading')}><ui.StateDot state="ongoing" /></div> : !error && <div className="vc-empty">{t('sourcingHistoryEmpty')}</div>}
      </ui.Modal>
      {confirming && <ui.Modal open className="vc-sourcing-confirm-modal" title={t(confirming === 'clear' ? 'sourcingHistoryClearDeleted' : 'sourcingHistoryRemoveSelected')} closeLabel={t('close')} onClose={() => { if (!removing) setConfirming(undefined) }} footer={<div className="vc-sourcing-row"><ui.Button variant="outline" data-modal-autofocus disabled={removing} onClick={() => setConfirming(undefined)}>{t('cancel')}</ui.Button><ui.Button variant="primary" disabled={removing} onClick={() => { void mutate() }}>{t(confirming === 'clear' ? 'sourcingHistoryClearDeleted' : 'sourcingHistoryRemoveSelected')}</ui.Button></div>}><p>{t(confirming === 'clear' ? 'sourcingHistoryClearConfirm' : 'sourcingHistoryRemoveConfirm').replace('{count}', String(confirming === 'clear' ? list?.deletedCount ?? 0 : ids.length))}</p>{confirming === 'clear' && <ui.Checkbox checked={clearDedup} disabled={removing} onChange={setClearDedup} label={t('sourcingHistoryClearAlsoDedup')} />}{error && <p className="vc-notice" role="alert">{t(error)}</p>}</ui.Modal>}
      {previewEntry && <HistoryPreview entry={previewEntry} t={t} onClose={closePreview} navigation={{ positionLabel: t('sourcingSkillSamplePosition').replace('{current}', String(previewIndex + 1)).replace('{total}', String(previewEntries.length)), previousLabel: t('wallpaperGalleryPrevious'), nextLabel: t('wallpaperGalleryNext'), ...(previousId ? { onPrevious: previousPreview } : {}), ...(nextId ? { onNext: nextPreview } : {}) }} />}
    </React.Fragment>
  }
}
