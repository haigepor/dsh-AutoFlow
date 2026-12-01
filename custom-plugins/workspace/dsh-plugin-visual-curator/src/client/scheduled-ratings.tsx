/** @jsxRuntime classic */
/** @jsx React.createElement */
/** @jsxFrag React.Fragment */
/** Counts and read-only previews share one complete server rating window. */
import { serverReferenceCatalogSchema, type ServerReferenceCatalog } from '../shared/server-references.ts'
import { createReferencePreview } from './reference-preview.tsx'
import { galleryImageSource } from './gallery-media.tsx'
import type { ScheduledRatingsProps } from './scheduled-pipeline.tsx'

type Grade = 'S' | 'A'

const maxSelectable = 50

/** @param React Host runtime. @param ui Project primitives. @returns Rating choices with counts, a read-only gallery, and a selectable per-image picker. */
export function createScheduledRatings(React: typeof import('react'), ui: typeof import('@deepseek-ai/dsh-client-ui-primitives')) {
  const ReferencePreview = createReferencePreview(React, ui)
  return function ScheduledRatings({ invoke, t, selected, onToggle, selectedKeys = [], onSelectKeys = () => {} }: ScheduledRatingsProps) {
    const [catalog, setCatalog] = React.useState<ServerReferenceCatalog | null>(null)
    const [reading, setReading] = React.useState(true)
    const [failed, setFailed] = React.useState(false)
    const [attempt, setAttempt] = React.useState(0)
    const [modal, setModal] = React.useState<{ mode: 'view' | 'edit'; grade: Grade } | null>(null)
    const [draftKeys, setDraftKeys] = React.useState<string[]>([])
    const [visible, setVisible] = React.useState(40)
    React.useEffect(() => {
      const controller = new AbortController()
      setReading(true)
      setFailed(false)
      void invoke('server-reference-list', {}, controller.signal).then(value => {
        const next = serverReferenceCatalogSchema.parse(value)
        if (!controller.signal.aborted) setCatalog(next)
      }).catch(() => {
        if (!controller.signal.aborted) setFailed(true)
      }).finally(() => {
        if (!controller.signal.aborted) setReading(false)
      })
      return () => controller.abort()
    }, [invoke, attempt])
    const groups = React.useMemo(() => ({ S: catalog?.items.filter(image => image.grade === 'S') ?? [], A: catalog?.items.filter(image => image.grade === 'A') ?? [] }), [catalog])
    const images = modal === null ? [] : groups[modal.grade]
    const draftSet = React.useMemo(() => new Set(draftKeys), [draftKeys])
    const setDraftChecked = (key: string, checked: boolean) => {
      setDraftKeys(current => {
        if (checked) return current.includes(key) || current.length >= maxSelectable ? current : [...current, key]
        return current.filter(item => item !== key)
      })
    }
    const openModal = (mode: 'view' | 'edit') => {
      setVisible(40)
      if (mode === 'edit') setDraftKeys([...selectedKeys])
      setModal({ mode, grade: selected[0] ?? 'S' })
    }
    const confirmSelection = () => {
      const byKey = new Map<string, ServerReferenceCatalog['items'][number]>((catalog?.items ?? []).map(item => [item.key, item]))
      const implied = new Set<Grade>()
      const validKeys = draftKeys.filter(key => {
        const item = byKey.get(key)
        if (!item || item.grade !== 'S' && item.grade !== 'A') return false
        implied.add(item.grade)
        return true
      })
      onSelectKeys(validKeys, [...implied])
      setModal(null)
    }
    return <>
      <div className="vc-sa-row vc-sa-grade-row">
        <span className="vc-sa-row-label">{t('scheduledPipelineGrades')}</span>
        <div className="vc-sa-rating-controls">
          <div className="vc-sa-grade-pills" role="group" aria-label={t('scheduledPipelineGrades')}>
            {(['S', 'A'] as const).map(grade => <button key={grade} type="button" className="vc-sa-grade-pill" data-grade={grade} aria-pressed={selected.includes(grade)} onClick={() => onToggle(grade)}>
              <span className="vc-sa-grade-badge" aria-hidden="true">{grade}</span>
              <span>{t(grade === 'S' ? 'scheduledPipelineGradeS' : 'scheduledPipelineGradeA')}</span>
              {reading ? <span className="vc-skeleton-fill vc-sa-rating-count-skeleton" role="status" aria-label={t('serverReferenceLoading')} /> : <span className="vc-sa-rating-count">{catalog ? groups[grade].length : '—'}</span>}
            </button>)}
          </div>
          <div className="vc-sa-rating-actions">
            <ui.Button size="sm" variant="ghost" disabled={reading || !catalog} onClick={() => openModal('view')}>{t('scheduledPipelineViewImages')}</ui.Button>
            <ui.Button size="sm" variant="ghost" disabled={reading || !catalog} onClick={() => openModal('edit')}>{t('scheduledPipelineEditImages')}</ui.Button>
          </div>
        </div>
      </div>
      {selectedKeys.length > 0 && <div className="vc-sa-row vc-sa-selected-bar">
        <span className="vc-sa-selected-text">{t('scheduledPipelineSelectImagesSummary').replace('{count}', String(selectedKeys.length))}</span>
        <ui.Button size="sm" variant="ghost" onClick={() => onSelectKeys([], [])}>{t('scheduledPipelineSelectImagesClear')}</ui.Button>
      </div>}
      {failed && <div className="vc-sa-alert-row"><span role="alert">{t('serverReferenceReadError')}</span><ui.Button size="sm" variant="ghost" onClick={() => setAttempt(value => value + 1)}>{t('retry')}</ui.Button></div>}
      {modal !== null && catalog && <ui.Modal
        open
        title={t(modal.mode === 'edit' ? 'scheduledPipelineSelectImagesTitle' : 'scheduledPipelineGrades')}
        description={`${catalog.startDate} – ${catalog.endDate}`}
        closeLabel={t('close')}
        onClose={() => setModal(null)}
        className="vc-dialog vc-sa-ratings-dialog"
        footer={modal.mode === 'edit' ? <div className="vc-sa-ratings-footer">
          <div className="vc-sa-ratings-selection">
            <span>{draftKeys.length > 0 ? t('scheduledPipelineSelectImagesCount').replace('{count}', String(draftKeys.length)).replace('{max}', String(maxSelectable)) : t('scheduledPipelineSelectImagesAutoHint')}</span>
            {draftKeys.length > 0 && <ui.Button size="sm" variant="ghost" onClick={() => setDraftKeys([])}>{t('scheduledPipelineSelectImagesClear')}</ui.Button>}
          </div>
          <div className="vc-dataset-actions">
            <ui.Button variant="outline" onClick={() => setModal(null)}>{t('cancel')}</ui.Button>
            <ui.Button variant="primary" onClick={confirmSelection}>{t('scheduledPipelineSelectImagesConfirm')}</ui.Button>
          </div>
        </div> : undefined}
      >
        <div className="vc-sa-rating-tabs" role="group" aria-label={t('serverReferenceGrade')}>
          {(['S', 'A'] as const).map(grade => {
            const gradePicked = modal.mode === 'edit' ? groups[grade].filter(item => draftSet.has(item.key)).length : 0
            const gradeLabel = t(grade === 'S' ? 'scheduledPipelineGradeS' : 'scheduledPipelineGradeA')
            return <ui.Button key={grade} size="sm" variant="ghost" aria-pressed={modal.grade === grade} onClick={() => { setModal({ ...modal, grade }); setVisible(40) }}>
              {gradeLabel} · {groups[grade].length}{gradePicked > 0 ? ` (${gradePicked})` : ''}
            </ui.Button>
          })}
        </div>
        <div className="vc-sa-rating-results">
          {!images.length && <p role="status">{t('serverReferenceEmpty')}</p>}
          <div className="vc-task-reference-grid">{images.slice(0, visible).map(image => {
            const src = galleryImageSource(image.previewPath, '')
            const checked = modal.mode === 'edit' && draftSet.has(image.key)
            const selectionDisabled = modal.mode === 'edit' && !checked && draftKeys.length >= maxSelectable
            const displayName = image.name === image.itemId ? image.itemId : `${image.name} · ${image.itemId}`
            return <figure key={image.key} data-selected={checked || undefined}>
              <div className="vc-task-reference-image">
                <ReferencePreview
                  src={src}
                  href={src}
                  alt={displayName}
                  width={400}
                  height={300}
                  refreshKey={attempt}
                  t={t}
                  {...(modal.mode === 'edit' ? { onSelect: () => setDraftChecked(image.key, !checked), selected: checked, selectionDisabled } : {})}
                />
              </div>
              <figcaption title={displayName}>
                {modal.mode === 'edit'
                  ? <ui.Checkbox label={displayName} title={displayName} checked={checked} disabled={selectionDisabled} onChange={next => setDraftChecked(image.key, next)} />
                  : <span>{image.name}</span>}
                {image.score !== null && <small>{t('serverReferenceScore')} {image.score}</small>}
              </figcaption>
            </figure>
          })}</div>
          {visible < images.length && <ui.Button variant="outline" className="vc-task-more" onClick={() => setVisible(value => value + 40)}>{t('taskMoreResults')} · {visible} / {images.length}</ui.Button>}
        </div>
      </ui.Modal>}
    </>
  }
}
