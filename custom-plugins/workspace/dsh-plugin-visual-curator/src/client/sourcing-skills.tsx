/** @jsxRuntime classic */
/** @jsx React.createElement */
/** Style Skills keep editable criteria and profile-owned samples together. */
import * as z from 'zod'
import { isBuiltinSourcingSkill, sourcingCriteriaSchema, sourcingSampleGradeSchema, sourcingSkillSchema, type SourcingCriteria, type SourcingSampleGrade, type SourcingSkill } from '../shared/sourcing.ts'
import type { WorkbenchActions } from './workbench.tsx'
import type { WorkbenchText } from './workbench-locale.ts'
import { createSelectField } from './select-field.tsx'

type Sample = SourcingSkill['samples'][number]
type SampleRole = Sample['role']
type Grade = SourcingSampleGrade
type GradeFilter = Grade | 'all' | 'ungraded'
const grades = sourcingSampleGradeSchema.options
const gradeOptions = [...grades, 'ungraded'] as const
const gradeFilters = ['all', ...gradeOptions] as const

function sampleResource(sample: Sample, thumbnail = false) {
  if (thumbnail && sample.thumbnailUrl) return sample.thumbnailUrl
  if (!thumbnail && sample.previewUrl) return sample.previewUrl
  if (sample.thumbnailUrl) return sample.thumbnailUrl
  const params = new URLSearchParams({ imageVersionId: sample.imageId })
  if (thumbnail) params.set('preview', 'thumbnail')
  return `/api/visual-curator/resource?${params}`
}

function skillSummary(criteria: SourcingCriteria, t: WorkbenchText) {
  return criteria.subject.trim() || criteria.composition.trim() || criteria.queries.slice(0, 3).join(' · ') || t('sourcingSkillNoDescription')
}

function skillCover(skill: SourcingSkill | undefined) {
  return skill?.samples.find(sample => sample.role === 'positive' && sample.grade === 'S')
    ?? skill?.samples.find(sample => sample.role === 'positive' && sample.grade === 'A')
    ?? skill?.samples.find(sample => sample.role === 'positive')
    ?? skill?.samples[0]
}

function gradeLabel(grade: GradeFilter, t: WorkbenchText) {
  if (grade === 'all') return t('sourcingAll')
  if (grade === 'ungraded') return t('sourcingSampleUngraded')
  return grade
}

type Draft = Omit<SourcingCriteria, 'queries'> & { queries: string }
const emptyDraft: Draft = { name: '', queries: '', subject: '', composition: '', lighting: '', color: '', negatives: '', markdown: '' }
const savedSkillSchema = z.object({ skill: sourcingSkillSchema })
const distillSchema = z.object({ criteria: sourcingCriteriaSchema })
const pickedFilesSchema = z.object({
  files: z.array(z.object({ path: z.string().min(1), name: z.string().min(1), readable: z.boolean().optional() })),
  cancelled: z.boolean().optional(),
})
const failureSchema = z.object({ code: z.string() })
const detailFields = [
  ['subject', 'sourcingSkillSubject', 5], ['composition', 'sourcingSkillComposition', 5], ['lighting', 'sourcingSkillLighting', 4],
  ['color', 'sourcingSkillColor', 4], ['negatives', 'sourcingSkillNegatives', 4], ['markdown', 'sourcingSkillMarkdown', 9],
] as const

function draftFrom(criteria: SourcingCriteria): Draft {
  return { ...criteria, queries: criteria.queries.join('\n') }
}

/** @param actions Native reference picker. @param signal Picker lifetime. @param title Localized dialog title. @returns Validated file references for Host ingestion. */
export async function pickSourcingFiles(actions: Pick<WorkbenchActions, 'pickLocalReferences'>, signal: AbortSignal, title: string) {
  const picked = pickedFilesSchema.parse(await actions.pickLocalReferences('file', signal, title))
  if (picked.cancelled) return []
  if (picked.files.some(file => file.readable === false)) throw new Error(title)
  return picked.files.map(({ path, name }) => ({ path, name }))
}

/** @param error Host error from a sourcing mutation. @param fallback Localized failure key. @returns A localized stale-request or task-limit key, otherwise the supplied fallback. */
export function sourcingFailure(error: unknown, fallback: Parameters<WorkbenchText>[0]): Parameters<WorkbenchText>[0] {
  const code = failureSchema.safeParse(error).data?.code
  if (code === 'revision-conflict') return 'sourcingConflict'
  if (code === 'SOURCING_RUN_LIMIT') return 'sourcingRunLimit'
  return fallback
}

/** @param React Shared React runtime. @param ui Shared controls. @returns The Style Skill library and editor. */
export function createSourcingSkills(React: typeof import('react'), ui: typeof import('@deepseek-ai/dsh-client-ui-primitives/client')) {
  const { Button, Input, TextArea, Modal, SegmentedTabs, Tag, StateDot, Tooltip } = ui
  const SelectField = createSelectField(React, ui)

  function SampleCardMenu({ sample, disabled, t, onGrade, onRemove }: { sample: Sample; disabled: boolean; t: WorkbenchText; onGrade(grade: Grade | null): void; onRemove(): void }) {
    const [open, setOpen] = React.useState(false)
    return <ui.Menu portal align="end" compact autoFocus open={open} onClose={() => setOpen(false)} selectedId={sample.grade ?? 'ungraded'} items={[
      { type: 'label', id: 'grade-heading', text: t('sourcingSkillSampleGradeLabel') },
      ...gradeOptions.map(value => ({ id: value, label: gradeLabel(value, t), disabled })),
      { type: 'separator', id: 'remove-sep' },
      { id: 'remove', label: t('sourcingRemoveSample'), icon: <ui.IconTrashOutlineRegular size={14} />, danger: true, disabled },
    ]} onSelect={value => { setOpen(false); if (value === 'remove') onRemove(); else if (value === 'ungraded') onGrade(null); else if (value === 'S' || value === 'A') onGrade(value) }} anchor={<Button type="button" size="sm" variant="ghost" className="vc-skills-card-menu-btn" disabled={disabled} title={t('sourcingSampleActions').replace('{name}', () => sample.name)} aria-label={t('sourcingSampleActions').replace('{name}', () => sample.name)} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(current => !current)}><ui.IconEllipsisOutlineRegular size={14} /></Button>} />
  }

  function SamplePreviewImage({ src, name, t }: { src: string; name: string; t: WorkbenchText }) {
    const [status, setStatus] = React.useState<'loading' | 'ready' | 'error'>('loading')
    const [attempt, setAttempt] = React.useState(0)
    const image = React.useRef<HTMLImageElement>(null)
    React.useEffect(() => { if (image.current?.complete && image.current.naturalWidth > 0) setStatus('ready') }, [attempt])
    return <React.Fragment>
      <img key={attempt} ref={image} src={src} alt={name} data-state={status} referrerPolicy="no-referrer" onLoad={() => setStatus('ready')} onError={() => setStatus('error')} />
      {status !== 'ready' && <div className="vc-sample-preview-feedback" role={status === 'error' ? 'alert' : 'status'}>
        <span><StateDot state={status === 'error' ? 'warning' : 'ongoing'} />{t(status === 'error' ? 'galleryPreviewError' : 'galleryPreviewLoading')}</span>
        {status === 'error' && <Button size="sm" variant="outline" onClick={() => { setStatus('loading'); setAttempt(value => value + 1) }}>{t('retry')}</Button>}
      </div>}
    </React.Fragment>
  }

  function SkillAvatar({ skill, className, size }: { skill: SourcingSkill | undefined; className: string; size: number }) {
    const cover = skillCover(skill)
    return <span className={className} aria-hidden="true">{cover ? <img src={sampleResource(cover, true)} alt="" loading="lazy" decoding="async" referrerPolicy="no-referrer" /> : <ui.IconSkillOutlineRegular size={size} />}</span>
  }

  function SampleThumbnail({ sample, t, onOpen }: { sample: Sample; t: WorkbenchText; onOpen(opener: HTMLButtonElement): void }) {
    return <button type="button" className="vc-sample-thumbnail" title={sample.name} aria-label={t('sourcingInspect').replace('{name}', () => sample.name)} onClick={event => { event.currentTarget.focus({ preventScroll: true }); onOpen(event.currentTarget) }}>
      <img src={sampleResource(sample, true)} alt="" loading="lazy" decoding="async" referrerPolicy="no-referrer" />
      <span className="vc-sourcing-sample-name" title={sample.name}>{sample.name}</span>
    </button>
  }

  return function SourcingSkills({ skills, actions, t, onChanged, onDeleted, onUseSkill, onRefresh }: {
    skills: readonly SourcingSkill[]
    actions: Pick<WorkbenchActions, 'directCrop' | 'pickLocalReferences'>
    t: WorkbenchText
    onChanged(skill: SourcingSkill): void
    onDeleted(id: SourcingSkill['id']): void
    onUseSkill(skill: SourcingSkill): void
    onRefresh(): void
  }) {
    const [chosen, setChosen] = React.useState<SourcingSkill['id'] | 'new' | null>(null)
    const [edit, setEdit] = React.useState<{ id: SourcingSkill['id'] | 'new'; revision?: number; value: Draft }>()
    const [editing, setEditing] = React.useState(false)
    const isEditing = chosen === 'new' || editing
    const [tab, setTab] = React.useState<'criteria' | 'samples'>('criteria')
    const [role, setRole] = React.useState<SampleRole>('positive')
    const [importGrade, setImportGrade] = React.useState<Grade>('S')
    const [gallery, setGallery] = React.useState<GradeFilter>('all')
    const [preview, setPreview] = React.useState<{ imageId: string; source: 'strip' | 'library' }>()
    const [pending, setPending] = React.useState<string>()
    const root = React.useRef<HTMLDivElement>(null)
    const detailHeading = React.useRef<HTMLHeadingElement>(null)
    const rosterReturnId = React.useRef<SourcingSkill['id'] | 'new' | null>(null)
    React.useEffect(() => {
      if (chosen !== null) detailHeading.current?.focus({ preventScroll: true })
    }, [chosen])
    React.useEffect(() => {
      if (chosen !== null || pending !== undefined || rosterReturnId.current === null) return
      const buttons = root.current?.querySelectorAll<HTMLButtonElement>('[data-sourcing-skill-id]')
      const target = buttons && [...buttons].find(button => button.dataset.sourcingSkillId === rosterReturnId.current)
      const fallback = root.current?.querySelector<HTMLButtonElement>('[data-sourcing-skill-id="new"]')
      const focusTarget = target ?? fallback
      focusTarget?.focus({ preventScroll: true })
      rosterReturnId.current = null
    }, [chosen, pending])
    const returnFocus = React.useRef<{ opener: HTMLElement; scroller: HTMLElement; left: number; top: number } | undefined>(undefined)
    const closePreview = React.useCallback(() => setPreview(undefined), [])
    React.useEffect(() => {
      if (preview || !returnFocus.current) return
      const { opener, scroller, top, left } = returnFocus.current
      returnFocus.current = undefined
      if (opener.isConnected) {
        opener.focus({ preventScroll: true })
        scroller.scrollTop = top
        scroller.scrollLeft = left
      } else detailHeading.current?.focus({ preventScroll: true })
    }, [preview])
    const [confirmation, setConfirmation] = React.useState<'reset' | 'delete' | 'reset-history'>()
    const [historyNotice, setHistoryNotice] = React.useState<{ name: string; cleared: number }>()
    const [error, setError] = React.useState<Parameters<WorkbenchText>[0]>()
    const [draftReady, setDraftReady] = React.useState(false)
    const active = React.useRef<AbortController | null>(null)
    React.useEffect(() => () => active.current?.abort(), [])

    const skill = chosen === null || chosen === 'new' ? undefined : skills.find(item => item.id === chosen)
    const editorId = skill?.id ?? 'new'
    const savedDraft = skill ? draftFrom(skill.criteria) : emptyDraft
    const draft = edit?.id === editorId ? edit.value : savedDraft
    const parsed = sourcingCriteriaSchema.safeParse({ ...draft, queries: draft.queries.split('\n').map(line => line.trim()).filter(Boolean) })
    const editorKey = React.useId()
    const changed = parsed.success && (!skill || JSON.stringify(parsed.data) !== JSON.stringify(skill.criteria))
    const revision = edit?.id === editorId ? edit.revision : skill?.revision

    function choose(id: SourcingSkill['id'] | 'new' | null) {
      if (id === null) rosterReturnId.current = chosen
      setChosen(id)
      setEditing(id === 'new')
      setHistoryNotice(undefined)
      setEdit(undefined)
      setDraftReady(false)
      setError(undefined)
      setTab('criteria')
      setGallery('all')
      setConfirmation(undefined)
      returnFocus.current = undefined
      setPreview(undefined)
    }

    React.useEffect(() => {
      if (!(chosen === 'new' || skill !== undefined) || preview || confirmation || pending !== undefined) return
      const handleEscape = (event: KeyboardEvent) => {
        if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing) return
        const target = event.target
        if (target instanceof Element && target.closest('input, textarea, select, [contenteditable="true"], [role="menu"], [role="dialog"]')) return
        if (document.querySelector('[role="menu"], [role="dialog"]')) return
        event.preventDefault()
        choose(null)
      }
      window.addEventListener('keydown', handleEscape)
      return () => window.removeEventListener('keydown', handleEscape)
    }, [chosen, skill, preview, confirmation, pending])

    function change(field: keyof Draft, value: string) {
      if (!isEditing) return
      setEdit({ id: editorId, ...(revision !== undefined ? { revision } : {}), value: { ...draft, [field]: value } })
    }

    function updateSkill(saved: SourcingSkill, retainDraft = false) {
      onChanged(saved)
      if (!retainDraft) {
        choose(saved.id)
      } else if (edit?.id === saved.id && edit.revision === skill?.revision) {
        setEdit({ ...edit, revision: saved.revision })
      }
    }

    async function perform(operation: string, fallback: Parameters<WorkbenchText>[0], work: (signal: AbortSignal) => Promise<void>) {
      if (active.current) return
      const controller = new AbortController()
      active.current = controller
      setPending(operation)
      setError(undefined)
      try {
        await work(controller.signal)
      } catch (failure) {
        if (!controller.signal.aborted) setError(sourcingFailure(failure, fallback))
      } finally {
        if (active.current === controller) active.current = null
        if (!controller.signal.aborted) setPending(undefined)
      }
    }

    async function save() {
      if (!parsed.success) { setTab('criteria'); setError('sourcingSkillInvalid'); return }
      await perform('save', 'sourcingSkillActionError', async signal => {
        const args = { criteria: parsed.data, ...(skill && revision !== undefined ? { id: skill.id, revision } : {}) }
        const saved = savedSkillSchema.parse(await actions.directCrop('sourcing-skill-save', args, signal))
        signal.throwIfAborted()
        updateSkill(saved.skill)
      })
    }

    async function addSamples() {
      if (!skill) return
      await perform('sourcing-skill-add-samples', 'sourcingSampleImportError', async signal => {
        const files = await pickSourcingFiles(actions, signal, t('sourcingAddSamples'))
        if (!files.length) return
        const saved = savedSkillSchema.parse(await actions.directCrop('sourcing-skill-add-samples', { id: skill.id, revision: skill.revision, role, grade: importGrade, files }, signal))
        signal.throwIfAborted()
        updateSkill(saved.skill, true)
      })
    }

    async function editSample(sample: Sample, grade?: Grade | null) {
      if (!skill) return
      const operation = grade === undefined ? 'sourcing-skill-remove-sample' : 'sourcing-skill-update-sample'
      await perform(operation, 'sourcingSkillActionError', async signal => {
        const target = { id: skill.id, revision: skill.revision, imageId: sample.imageId }
        const saved = savedSkillSchema.parse(await actions.directCrop(operation, grade === undefined ? target : { ...target, grade }, signal))
        signal.throwIfAborted()
        if (preview) {
          const remaining = preview.source === 'library'
            ? saved.skill.samples.filter(item => item.role === role && (gallery === 'all' || (item.grade ?? 'ungraded') === gallery))
            : [...saved.skill.samples].sort((left, right) => sampleOrder(left) - sampleOrder(right)).slice(0, 6)
          if (!remaining.some(item => item.imageId === preview.imageId)) {
            const next = remaining[Math.min(previewIndex, remaining.length - 1)]
            setPreview(current => current === preview ? (next ? { ...preview, imageId: next.imageId } : undefined) : current)
          }
        }
        updateSkill(saved.skill, true)
      })
    }

    async function distill() {
      if (!skill) return
      await perform('distill', 'sourcingDistillError', async signal => {
        const { criteria } = distillSchema.parse(await actions.directCrop('sourcing-skill-distill', { id: skill.id, revision: skill.revision }, signal))
        signal.throwIfAborted()
        setEdit({ id: skill.id, revision: skill.revision, value: { ...draftFrom(criteria), name: draft.name } })
        setDraftReady(true)
        setEditing(true)
        setTab('criteria')
      })
    }

    async function confirm() {
      if (!skill || !confirmation) return
      if (confirmation === 'reset-history') {
        setHistoryNotice(undefined)
        await perform('reset-history', 'sourcingResetHistoryError', async signal => {
          const result = z.object({ reset: z.literal(true), cleared: z.number().int().nonnegative() }).parse(await actions.directCrop('sourcing-skill-reset-history', { id: skill.id }, signal))
          signal.throwIfAborted()
          setHistoryNotice({ name: skill.criteria.name, cleared: result.cleared })
          setConfirmation(undefined)
        })
        return
      }
      await perform(confirmation, 'sourcingSkillActionError', async signal => {
        const args = { id: skill.id, revision: skill.revision }
        if (confirmation === 'delete') {
          await actions.directCrop('sourcing-skill-delete', args, signal)
          signal.throwIfAborted()
          choose(null)
          onDeleted(skill.id)
        } else {
          const saved = savedSkillSchema.parse(await actions.directCrop('sourcing-skill-reset', args, signal))
          signal.throwIfAborted()
          updateSkill(saved.skill)
        }
        setConfirmation(undefined)
      })
    }

    const working = pending !== undefined
    const hasPositiveSample = skill?.samples.some(sample => sample.role === 'positive') ?? false
    const hasDraft = edit?.id === editorId && JSON.stringify(edit.value) !== JSON.stringify(savedDraft)
    const samples = skill?.samples ?? []
    const sampleOrder = (sample: Sample) => sample.grade === 'S' ? 0 : sample.grade === 'A' ? 1 : 2
    const stripSamples = [...samples].sort((left, right) => sampleOrder(left) - sampleOrder(right)).slice(0, 6)
    const visibleSamples = samples.filter(sample => sample.role === role)
    const gallerySamples = gallery === 'all' ? visibleSamples : visibleSamples.filter(sample => (sample.grade ?? 'ungraded') === gallery)
    const sequence = preview?.source === 'library' ? gallerySamples : stripSamples
    const previewIndex = preview ? sequence.findIndex(sample => sample.imageId === preview.imageId) : -1
    const currentSample = sequence[previewIndex]
    const openPreview = (sample: Sample, source: 'strip' | 'library', opener: HTMLButtonElement) => {
      const scroller = root.current
      if (scroller) returnFocus.current = { opener, scroller, left: scroller.scrollLeft, top: scroller.scrollTop }
      setPreview({ imageId: sample.imageId, source })
    }
    const movePreview = (offset: number) => {
      const next = sequence[previewIndex + offset]
      if (preview && next) setPreview({ ...preview, imageId: next.imageId })
    }
    React.useEffect(() => {
      if (!currentSample) return
      const navigate = (event: KeyboardEvent) => {
        if (event.defaultPrevented || event.isComposing || event.altKey || event.ctrlKey || event.metaKey) return
        if (event.target instanceof Element && event.target.closest('input, textarea, select, [contenteditable="true"], [role="menu"], [aria-haspopup="menu"]')) return
        if (document.querySelector('[role="menu"]')) return
        if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
        event.preventDefault()
        movePreview(event.key === 'ArrowLeft' ? -1 : 1)
      }
      window.addEventListener('keydown', navigate)
      return () => window.removeEventListener('keydown', navigate)
    }, [currentSample, preview, previewIndex, sequence])
    const uniqueQueries = [...new Set(draft.queries.split('\n').map(query => query.trim()).filter(Boolean))]
    const previewPosition = t('sourcingSkillSamplePosition').replace('{current}', String(previewIndex + 1)).replace('{total}', String(sequence.length))
    const notice = error && <div className="vc-notice vc-sourcing-row" role="alert">{t(error)}{error === 'sourcingConflict' && <Button size="sm" onClick={() => { setEdit(undefined); setError(undefined); onRefresh() }}>{t('refresh')}</Button>}</div>
    const criteriaPanelId = `${editorKey}-criteria`
    const samplesPanelId = `${editorKey}-samples`
    const rolePanelId = `${editorKey}-sample-role`
    const gradeSummary = (items: readonly Sample[]) => t('sourcingSkillGradeSummary').replace('{s}', String(items.filter(sample => sample.grade === 'S').length)).replace('{a}', String(items.filter(sample => sample.grade === 'A').length))
    const showDetail = chosen === 'new' || skill !== undefined
    if (!showDetail) return <div ref={root} className="vc-sourcing-skills"><article className="vc-skills-list">
      <header className="vc-skills-list-header"><div className="vc-sourcing-heading"><h2>{t('sourcingSkills')}</h2><p>{t('sourcingSkillsIntro')}</p></div><Button size="sm" variant="outline" disabled={working} onClick={() => choose('new')}><ui.IconPlusOutlineRegular size={14} />{t('sourcingSkillNew')}</Button></header>
      {([true, false] as const).map(builtin => {
        const items = skills.filter(item => isBuiltinSourcingSkill(item.id) === builtin)
        if (builtin && !items.length) return null
        return <section className="vc-skills-group" key={String(builtin)}>
          <div className="vc-skills-group-head"><h3>{t(builtin ? 'sourcingSkillBuiltinGroup' : 'sourcingSkillCustomGroup')}</h3><span className="vc-sourcing-count">{items.length}</span></div>
          <ul className="vc-skills-roster-grid">
            {items.map(item => <li className="vc-skills-roster-item" key={item.id}>
              <button type="button" className="vc-skills-roster-button" data-sourcing-skill-id={item.id} disabled={working} aria-labelledby={`${editorKey}-${item.id}-name`} aria-describedby={`${editorKey}-${item.id}-desc`} onClick={() => choose(item.id)}>
                <SkillAvatar skill={item} className="vc-skills-roster-avatar" size={22} />
                <span className="vc-skills-roster-main">
                  <span className="vc-skills-roster-title"><span className="vc-skills-roster-name" title={item.criteria.name} id={`${editorKey}-${item.id}-name`}>{item.criteria.name}</span><Tag tone="neutral">{t(builtin ? 'sourcingSkillBuiltinBadge' : 'sourcingSkillCustomBadge')}</Tag></span>
                  <span className="vc-skills-roster-meta">{t('sourcingSkillQueryCount').replace('{count}', String(item.criteria.queries.length))}<span aria-hidden="true"> · </span>{t('sourcingSkillSampleCount').replace('{count}', String(item.samples.length))}</span>
                  <span className="vc-skills-roster-desc" id={`${editorKey}-${item.id}-desc`}>{skillSummary(item.criteria, t)}</span>
                </span>
                <span className="vc-skills-roster-chevron" aria-hidden="true"><ui.IconChevronRightOutlineRegular size={14} /></span>
              </button>
            </li>)}
            {!builtin && <li className="vc-skills-roster-item"><button type="button" className="vc-skills-roster-button" data-sourcing-skill-id="new" disabled={working} aria-labelledby={`${editorKey}-new-name`} aria-describedby={`${editorKey}-new-desc`} onClick={() => choose('new')}>
              <span className="vc-skills-roster-avatar" aria-hidden="true"><ui.IconPlusOutlineRegular size={24} /></span>
              <span className="vc-skills-roster-main"><span className="vc-skills-roster-name" id={`${editorKey}-new-name`}>{t('sourcingSkillNew')}</span><span className="vc-skills-roster-desc" id={`${editorKey}-new-desc`}>{t('sourcingSkillNewHint')}</span></span>
              <span className="vc-skills-roster-chevron" aria-hidden="true"><ui.IconChevronRightOutlineRegular size={14} /></span>
            </button></li>}
          </ul>
        </section>
      })}
    </article></div>

    return <div ref={root} className="vc-sourcing-skills"><article className="vc-skills-detail">
      <nav className="vc-skills-detail-nav" aria-label={t('sourcingSkillLibrary')}><button type="button" className="vc-skills-detail-crumb" disabled={working} onClick={() => choose(null)}><ui.IconChevronLeftOutlineRegular size={14} aria-hidden="true" />{t('sourcingSkills')}</button></nav>
      <header className="vc-skills-detail-hero">
        <div className="vc-skills-detail-hero-main">
          <SkillAvatar skill={skill} className="vc-skills-detail-avatar" size={28} />
          <div className="vc-skills-detail-meta">
            <div className="vc-skills-detail-title-row"><h2 ref={detailHeading} tabIndex={-1} title={draft.name.trim() || skill?.criteria.name || t('sourcingSkillNew')}>{draft.name.trim() || skill?.criteria.name || t('sourcingSkillNew')}</h2>{skill && <Tag tone="neutral">{t(isBuiltinSourcingSkill(skill.id) ? 'sourcingSkillBuiltinBadge' : 'sourcingSkillCustomBadge')}</Tag>}{hasDraft && <Tag tone="warning">{t('sourcingUnsavedDraft')}</Tag>}</div>
            <p className="vc-skills-detail-summary">{skill ? skillSummary(skill.criteria, t) : t('sourcingSkillNewHint')}</p>
            <div className="vc-skills-detail-stats"><span>{t('sourcingSkillQueryCount').replace('{count}', String(skill?.criteria.queries.length ?? 0))}</span><span aria-hidden="true">·</span><span>{t('sourcingSkillSampleCount').replace('{count}', String(samples.length))}</span><span aria-hidden="true">·</span><span>{gradeSummary(samples)}</span></div>
          </div>
        </div>
        <div className="vc-skills-detail-actions">
          {skill && <Button size="sm" variant={hasDraft ? 'outline' : 'primary'} disabled={working || hasDraft} onClick={() => onUseSkill(skill)}>{t('sourcingUseSkill')}</Button>}
          {skill && !isEditing && <Button size="sm" variant="outline" disabled={working} onClick={() => { setError(undefined); setEditing(true) }}><ui.IconEditOutlineRegular size={14} aria-hidden="true" />{t('sourcingSkillEdit')}</Button>}
          {skill && isEditing && <Button size="sm" variant="ghost" disabled={working} onClick={() => { setEdit(undefined); setDraftReady(false); setError(undefined); setEditing(false) }}>{t('sourcingSkillCancelEdit')}</Button>}
          {isEditing && <Button size="sm" variant={hasDraft || !skill ? 'primary' : 'outline'} type="submit" form={`${editorKey}-form`} disabled={working || (parsed.success && !changed)} aria-busy={pending === 'save'}>{pending === 'save' && <StateDot state="ongoing" />}{t(skill ? 'sourcingSkillSave' : 'sourcingSkillCreate')}</Button>}
          {skill && <Button size="sm" variant="ghost" disabled={working} onClick={() => { setError(undefined); setConfirmation('reset-history') }}>{t('sourcingResetHistory')}</Button>}
          {skill && (isBuiltinSourcingSkill(skill.id) ? <Button size="sm" variant="ghost" disabled={working} onClick={() => { setError(undefined); setConfirmation('reset') }}>{t('sourcingSkillReset')}</Button>
            : <Button size="sm" variant="ghost" disabled={working} onClick={() => { setError(undefined); setConfirmation('delete') }}>{t('sourcingSkillDelete')}</Button>)}
        </div>
      </header>
      <SegmentedTabs<'criteria' | 'samples'> variant="underline" className="vc-skills-detail-tabs" label={t('sourcingSkillDetailTabs')} value={tab} onChange={setTab} items={[
        { value: 'criteria', label: t('sourcingSkillTabCriteria'), id: `${editorKey}-tab-criteria`, panelId: criteriaPanelId },
        { value: 'samples', label: <React.Fragment>{t('sourcingSkillTabSamples')} <span className="vc-sourcing-count">{samples.length}</span></React.Fragment>, id: `${editorKey}-tab-samples`, panelId: samplesPanelId },
      ]} />
      {!confirmation && notice}
      {historyNotice && <p className="vc-notice" role="status">{t(historyNotice.cleared ? 'sourcingResetHistoryDone' : 'sourcingResetHistoryEmpty').replace('{count}', String(historyNotice.cleared)).replace('{name}', () => historyNotice.name)}</p>}
      {draftReady && <div className="vc-sourcing-callout" role="status"><ui.IconSparkleRegular size={16} /><p>{t('sourcingDraftReady')}</p></div>}
      <div id={criteriaPanelId} className="vc-skills-detail-panel" role="tabpanel" aria-labelledby={`${editorKey}-tab-criteria`} hidden={tab !== 'criteria'}>
        {stripSamples.length > 0 && <section className="vc-skills-detail-section vc-skills-sample-strip"><header><h3>{t('sourcingSkillSamples')}</h3><span className="vc-skills-strip-summary">{gradeSummary(samples)}</span><Button size="sm" variant="ghost" onClick={() => setTab('samples')}>{t('sourcingSkillManageSamples').replace('{count}', String(samples.length))}<ui.IconChevronRightOutlineRegular size={14} /></Button></header>
          <ul className="vc-skills-sample-strip-grid">{stripSamples.map(sample => <li key={sample.imageId} data-grade={sample.grade ?? 'ungraded'}><SampleThumbnail sample={sample} t={t} onOpen={opener => openPreview(sample, 'strip', opener)} /><span className="vc-skills-strip-badge">{t(sample.role === 'positive' ? 'sourcingPositive' : 'sourcingNegative')} · {gradeLabel(sample.grade ?? 'ungraded', t)}</span></li>)}</ul>
        </section>}
        <form id={`${editorKey}-form`} className="vc-skills-editor" data-readonly={!isEditing || undefined} noValidate onSubmit={event => { event.preventDefault(); void save() }}>
          <section className="vc-skills-card">
            <h3>{t('sourcingSkillBasics')}</h3>
            <div className="vc-skills-field"><label htmlFor={`${editorKey}-name`}>{t('sourcingSkillName')}</label><Input id={`${editorKey}-name`} required maxLength={160} disabled={working} readOnly={!isEditing} value={draft.name} onChange={event => change('name', event.target.value)} /></div>
            <div className="vc-skills-field" data-field="queries">
              <div className="vc-skills-field-head"><label htmlFor={`${editorKey}-queries-input`}>{t('sourcingSkillQueries')}</label><span>{t('sourcingSkillQueryLimitCounter').replace('{count}', String(uniqueQueries.length))}</span></div>
              <small id={`${editorKey}-queries-hint`} className="vc-sourcing-muted">{t('sourcingSkillQueriesHint')}</small>
              <TextArea id={`${editorKey}-queries-input`} required rows={4} maxLength={1931} disabled={working} readOnly={!isEditing} aria-describedby={`${editorKey}-queries-hint`} value={draft.queries} onChange={event => change('queries', event.target.value)} />
              <div className="vc-skills-query-chips">{uniqueQueries.slice(0, 12).map(query => <Tag key={query} tone="neutral">{query}</Tag>)}</div>
            </div>
          </section>
          <section className="vc-skills-card"><div className="vc-sourcing-heading"><h3>{t('sourcingSkillCriteria')}</h3><p>{t('sourcingSkillCriteriaHint')}</p></div>
            <div className="vc-skills-criteria-grid">{detailFields.map(([field, label, rows]) => <div key={field} data-field={field} className={`vc-skills-field${field === 'negatives' || field === 'markdown' ? ' vc-skills-field-full' : ''}`}><label htmlFor={`${editorKey}-${field}`}>{t(label)}</label>
              <TextArea id={`${editorKey}-${field}`} rows={rows} maxLength={field === 'markdown' ? 8000 : 2000} disabled={working} readOnly={!isEditing} value={draft[field]} onChange={event => change(field, event.target.value)} />
            </div>)}</div>
          </section>
        </form>

      </div>
      <section id={samplesPanelId} className="vc-skills-detail-panel" role="tabpanel" aria-labelledby={`${editorKey}-tab-samples`} hidden={tab !== 'samples'}>
        <div className="vc-skills-samples-header"><div className="vc-skills-samples-toolbar">
          <SegmentedTabs<SampleRole> size="sm" className="vc-skills-role-tabs" label={t('sourcingSampleRole')} value={role} onChange={setRole} items={[
            { value: 'positive', label: t('sourcingPositive'), id: `${editorKey}-positive`, panelId: rolePanelId, disabled: working },
            { value: 'negative', label: t('sourcingNegative'), id: `${editorKey}-negative`, panelId: rolePanelId, disabled: working },
          ]} />
          <div className="vc-skills-samples-actions"><div className="vc-skills-import-grade"><span>{t('sourcingSampleImportGrade')}</span><SelectField label={t('sourcingSampleImportGrade')} value={importGrade} disabled={!skill || working} options={grades.map(value => ({ value, label: value }))} onChange={value => { if (value === 'S' || value === 'A') setImportGrade(value) }} /></div>
            <Button className="vc-skills-upload" size="sm" variant="outline" disabled={!skill || working} aria-busy={pending === 'sourcing-skill-add-samples'} onClick={() => { void addSamples() }}>{pending === 'sourcing-skill-add-samples' ? <StateDot state="ongoing" /> : <ui.IconUploadOutlineRegular size={14} />}{t('sourcingAddSamples')}</Button>
            <Button size="sm" variant="outline" disabled={working || !hasPositiveSample} onClick={() => { void distill() }} aria-busy={pending === 'distill'} aria-describedby={`${editorKey}-distill-hint`}>{pending === 'distill' ? <StateDot state="ongoing" /> : <ui.IconSparkleRegular size={14} />}{t('sourcingDistill')}</Button>
          </div>
        </div>

        </div>
        <div id={rolePanelId} role="tabpanel" aria-labelledby={`${editorKey}-${role}`}>
          <div className="vc-skills-samples-subbar"><div className="vc-skills-grade-filters" role="group" aria-label={t('sourcingSampleFilter')}>{gradeFilters.map(filter => <Button key={filter} size="sm" variant={filter === gallery ? 'outline' : 'ghost'} aria-pressed={filter === gallery} disabled={working} onClick={() => setGallery(filter)}>{gradeLabel(filter, t)}<span className="vc-sourcing-count">{filter === 'all' ? visibleSamples.length : visibleSamples.filter(sample => (sample.grade ?? 'ungraded') === filter).length}</span></Button>)}</div><p id={`${editorKey}-distill-hint`} className="vc-skills-distill-hint">{t('sourcingDistillHint')}</p></div>
          {gallerySamples.length ? <ul className="vc-skills-library-grid">{gallerySamples.map(sample => <li key={sample.imageId} className="vc-skills-library-card" data-grade={sample.grade ?? 'ungraded'} data-role={sample.role}>
            <div className="vc-skills-library-image"><SampleThumbnail sample={sample} t={t} onOpen={opener => openPreview(sample, 'library', opener)} /><span className="vc-skills-card-grade">{gradeLabel(sample.grade ?? 'ungraded', t)}</span></div>
                         <div className="vc-skills-library-meta"><span className="vc-sourcing-sample-name" title={sample.name}>{sample.name}</span><SampleCardMenu sample={sample} disabled={working} t={t} onGrade={grade => { void editSample(sample, grade) }} onRemove={() => { void editSample(sample) }} /></div>
          </li>)}</ul> : <p className="vc-skills-samples-empty vc-sourcing-muted">{t(!skill ? 'sourcingSaveBeforeSamples' : gallery === 'all' ? 'sourcingSamplesEmpty' : 'sourcingSampleGradeEmpty')}</p>}
        </div>

      </section>
      {currentSample && <Modal open onClose={closePreview} title={currentSample.name} closeLabel={t('close')} className="vc-dialog vc-sample-preview-modal" contentClassName="vc-sample-preview-content" footer={<div className="vc-sample-preview-footer">
        <div><Button size="sm" variant="outline" disabled={previewIndex <= 0} onClick={() => movePreview(-1)}>{t('wallpaperGalleryPrevious')}</Button><span aria-live="polite">{previewPosition}</span><Button size="sm" variant="outline" disabled={previewIndex + 1 >= sequence.length} onClick={() => movePreview(1)}>{t('wallpaperGalleryNext')}</Button></div>
        <Button variant="outline" onClick={closePreview}>{t('close')}</Button>
      </div>}>
        <div className="vc-sample-preview-layout">
          <div className="vc-sample-preview-stage">
            <SamplePreviewImage key={sampleResource(currentSample)} src={sampleResource(currentSample)} name={currentSample.name} t={t} />
            {sequence.length > 1 && <React.Fragment>
              <Tooltip portal label={t('wallpaperGalleryPrevious')} side="top"><Button className="vc-sample-preview-nav vc-sample-preview-previous" variant="outline" aria-label={t('wallpaperGalleryPrevious')} disabled={previewIndex <= 0} onClick={() => movePreview(-1)}><ui.IconChevronLeftOutlineRegular size={18} /></Button></Tooltip>
              <Tooltip portal label={t('wallpaperGalleryNext')} side="top"><Button className="vc-sample-preview-nav vc-sample-preview-next" variant="outline" aria-label={t('wallpaperGalleryNext')} disabled={previewIndex + 1 >= sequence.length} onClick={() => movePreview(1)}><ui.IconChevronRightOutlineRegular size={18} /></Button></Tooltip>
            </React.Fragment>}
          </div>
          <aside className="vc-sample-preview-aside">
            <header><h3>{t('sourcingSkillSamplePreviewMeta')}</h3><Tag tone="neutral">{previewPosition}</Tag></header>
            <dl>
              <div><dt>{t('sourcingSkillSampleRoleLabel')}</dt><dd><Tag tone="neutral">{t(currentSample.role === 'positive' ? 'sourcingPositive' : 'sourcingNegative')}</Tag></dd></div>
              <div><dt>{t('sourcingSkillSampleGradeLabel')}</dt><dd><SelectField label={t('sourcingSampleGradeFor').replace('{name}', () => currentSample.name)} value={currentSample.grade ?? 'ungraded'} disabled={working} options={gradeOptions.map(value => ({ value, label: gradeLabel(value, t) }))} onChange={value => {
                if (value === 'ungraded') void editSample(currentSample, null)
                else if (value === 'S' || value === 'A') void editSample(currentSample, value)
              }} /></dd></div>
              <div><dt>{t('sourcingSkillSampleFile')}</dt><dd>{currentSample.name}</dd></div>
            </dl>
            {error && <p className="vc-notice" role="alert">{t(error)}</p>}
            <Button className="vc-sample-preview-remove" variant="outline" disabled={working} aria-label={t('sourcingRemoveNamedSample').replace('{name}', () => currentSample.name)} onClick={() => { void editSample(currentSample) }}>{t('sourcingRemoveSample')}</Button>
          </aside>
        </div>
      </Modal>}
      {confirmation && skill && <Modal open className="vc-sourcing-confirm-modal" title={t(confirmation === 'reset-history' ? 'sourcingResetHistory' : confirmation === 'reset' ? 'sourcingSkillReset' : 'sourcingSkillDelete')} closeLabel={t('close')} onClose={() => { if (!working) { setConfirmation(undefined); setError(undefined) } }} footer={<div className="vc-sourcing-row">
        <Button variant="outline" disabled={working} data-modal-autofocus={confirmation === 'reset-history' || undefined} onClick={() => { setConfirmation(undefined); setError(undefined) }}>{t('cancel')}</Button>
        <Button variant="primary" disabled={working} onClick={() => { void confirm() }}>{working && <StateDot state="ongoing" />}{t(confirmation === 'reset-history' ? 'sourcingResetHistory' : confirmation === 'reset' ? 'sourcingSkillReset' : 'sourcingSkillDelete')}</Button>
      </div>}>
        <p>{t(confirmation === 'reset-history' ? 'sourcingResetHistoryConfirm' : confirmation === 'reset' ? 'sourcingSkillResetConfirm' : 'sourcingSkillDeleteConfirm').replace('{name}', () => skill.criteria.name)}</p>
        {error && <p role="alert">{t(error)}</p>}
      </Modal>}
    </article></div>
  }
}
