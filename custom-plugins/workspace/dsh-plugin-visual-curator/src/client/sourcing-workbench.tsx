/** @jsxRuntime classic */
/** @jsx React.createElement */
/** Finds, reviews, and hands off eligible images through the profile's sourcing operations. */
import { z } from 'zod'
import {
  sourcingHandoffSchema, sourcingOrientationSchema, sourcingPotentialSchema, sourcingRuleIds, sourcingRunSchema, sourcingSearchModeSchema, sourcingSkillSchema,
  type SourcingCandidate, type SourcingOrientation, type SourcingRun, type SourcingSearchMode, type SourcingSkill, type SourcingStatus,
} from '../shared/sourcing.ts'
import type { Json } from './contract.ts'
import { createSelectField } from './select-field.tsx'
import { createSourcingPotentialTag, sourcingPotentialLabels } from './sourcing-adaptation.tsx'
import { sourcingStageLabels } from './sourcing-policy.tsx'
import { createSourcingSkills, sourcingFailure } from './sourcing-skills.tsx'
import type { WorkbenchActions } from './workbench.tsx'
import type { WorkbenchText } from './workbench-locale.ts'

/** Skills returned by the active profile. */
export const skillsViewSchema = z.object({ skills: z.array(sourcingSkillSchema) })
const runsViewSchema = z.object({ runs: z.array(sourcingRunSchema), pollIntervalMs: z.number().int().positive() })
const runReadSchema = z.object({ run: sourcingRunSchema })
const filters = ['all', 'passed', 'blocked', 'style-rejected', 'needs-review', 'pending', 'error'] as const
const potentialFilters = ['all', ...sourcingPotentialSchema.options] as const
const potentialLabels = { all: 'sourcingAllPotential', ...sourcingPotentialLabels } as const
const candidateLabels = {
  all: 'sourcingAll', passed: 'sourcingPassed', blocked: 'sourcingBlocked', 'style-rejected': 'sourcingRejected',
  'needs-review': 'sourcingNeedsReview', pending: 'sourcingPending', error: 'sourcingError',
} as const
const candidateTones = {
  passed: 'success', blocked: 'danger', 'style-rejected': 'neutral', 'needs-review': 'warning', pending: 'info', error: 'danger',
} as const satisfies Record<SourcingStatus, import('@deepseek-ai/dsh-client-ui-primitives/client').TagTone>
const runLabels = { running: 'sourcingRunRunning', complete: 'sourcingRunComplete', stopped: 'sourcingRunStopped', error: 'sourcingRunError' } as const
const runDotStates = { running: 'ongoing', complete: 'done', stopped: 'idle', error: 'error' } as const
const orientationLabels = { portrait: 'sourcingOrientationPortrait', any: 'sourcingOrientationAny', landscape: 'sourcingOrientationLandscape', squarish: 'sourcingOrientationSquarish' } as const
const modeLabels = { 'unsplash-api': 'sourcingUnsplash', local: 'sourcingLocal' } as const
const searchModeLabels = { hybrid: 'sourcingSearchHybrid', keyword: 'sourcingSearchKeyword', visual: 'sourcingSearchVisual' } as const
const retrievalLabels = { keyword: 'sourcingRetrievalKeyword', visual: 'sourcingRetrievalVisual', both: 'sourcingRetrievalBoth', related: 'sourcingRetrievalRelated' } as const
const retrievalNoticeLabels = { 'no-positive-samples': 'sourcingNoPositiveSamplesFallback', 'visual-fallback-keyword': 'sourcingVisualFallbackKeyword' } as const
const sampleGradeOrder = { S: 0, A: 1, ungraded: 2 } as const
const decisionLabels = { pass: 'sourcingPass', fail: 'sourcingFail', unclear: 'sourcingUnclear' } as const
const decisionTones = { pass: 'success', fail: 'danger', unclear: 'warning' } as const

type CandidateId = SourcingCandidate['id']
type Filter = typeof filters[number]
type TextKey = Parameters<WorkbenchText>[0]
type RetryKey = { args: string; operationId: string }
type Confirmation = { kind: 'delete'; run: SourcingRun } | { kind: 'handoff'; run: SourcingRun; candidateIds: CandidateId[]; name: string } | { kind: 'reset-history'; skill: SourcingSkill }

function withValue(t: WorkbenchText, key: TextKey, value: string | number, token: 'name' | 'count') {
  return t(key).replace(`{${token}}`, () => String(value))
}

function operationId(previous: RetryKey | undefined, args: Json): RetryKey {
  const serialized = JSON.stringify(args)
  return previous?.args === serialized ? previous : { args: serialized, operationId: crypto.randomUUID() }
}

const INSPECTOR_MIN = 240, INSPECTOR_MAX = 560, INSPECTOR_DEFAULT = 312
const INSPECTOR_STORAGE_KEY = 'vc.sourcing.inspectorWidth'
function readInspectorWidth(): number {
  try {
    const saved = window.localStorage.getItem(INSPECTOR_STORAGE_KEY)
    const width = saved === null ? INSPECTOR_DEFAULT : Number(saved)
    return Number.isFinite(width) ? Math.max(INSPECTOR_MIN, Math.min(INSPECTOR_MAX, width)) : INSPECTOR_DEFAULT
  } catch (error) { /* Storage can be unavailable; the sidebar still has a usable default. */ return INSPECTOR_DEFAULT }
}
function writeInspectorWidth(width: number): void {
  try { window.localStorage.setItem(INSPECTOR_STORAGE_KEY, String(Math.round(width))) }
  catch (error) { /* Width changes remain available when browser storage is disabled. */ }
}

function attributionUrl(value: string | undefined) {
  return value?.startsWith('https://') ? value : undefined
}

function canAcceptStyle(candidate: SourcingCandidate) {
  const review = candidate.review
  return candidate.status === 'needs-review' && review?.style.decision === 'unclear' && sourcingRuleIds.every(rule => review.policy[rule].decision === 'pass')
}

/** @param React Shared React runtime. @param ui Shared controls. @returns Sourcing pages. */
export function createSourcingWorkbench(React: typeof import('react'), ui: typeof import('@deepseek-ai/dsh-client-ui-primitives/client')) {
  const { Button, Checkbox, Input, Modal, SegmentedTabs, StateDot, Tag } = ui
  const SelectField = createSelectField(React, ui)
  const PotentialTag = createSourcingPotentialTag(React, ui)
  const SourcingSkills = createSourcingSkills(React, ui)

  function TargetCountField({ value, disabled, t, onChange }: { value: string; disabled: boolean; t: WorkbenchText; onChange(value: string): void }) {
    const [open, setOpen] = React.useState(false)
    const [draft, setDraft] = React.useState(value)
    const inputId = React.useId()
    React.useEffect(() => { if (open) setDraft(value) }, [open, value])
    const count = Number(draft.trim())
    const validDraft = /^\d+$/.test(draft.trim()) && count >= 1 && count <= 50
    function applyCustom() { if (!disabled && validDraft) { onChange(String(count)); setOpen(false) } }
    return <ui.Menu className="vc-select" listClassName="vc-menu vc-target-count-menu" portal minWidthFromAnchor open={open} onClose={() => setOpen(false)} selectedId={value}
      items={[...['5', '10', '15', '20'].map(count => ({ id: count, label: withValue(t, 'sourcingTargetCount', count, 'count'), disabled })), { id: '', label: t('sourcingSinglePage'), disabled }]}
      onSelect={next => { onChange(next); setOpen(false) }} anchor={<Button className="vc-select-trigger" variant="outline" disabled={disabled} aria-label={t('sourcingTargetPassed')} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(current => !current)}>
        <span>{value ? withValue(t, 'sourcingTargetCount', value, 'count') : t('sourcingSinglePage')}</span><ui.IconChevronDownOutlineRegular size={12} />
      </Button>}>
      <div className="vc-target-custom-row">
        <div className="vc-target-custom-head"><label htmlFor={inputId}>{t('sourcingTargetCustom')}</label><span>{t('sourcingTargetRangeHint')}</span></div>
        <div className="vc-target-custom-controls"><input id={inputId} className="vc-target-custom-input" type="number" min={1} max={50} step={1} inputMode="numeric" value={draft} placeholder="1–50" disabled={disabled} onChange={event => setDraft(event.target.value)} onKeyDown={event => {
          if (event.key === 'Enter') { event.preventDefault(); event.stopPropagation(); applyCustom() }
          if (event.key === 'ArrowUp' || event.key === 'ArrowDown') { event.preventDefault(); event.stopPropagation(); setDraft(String(Math.max(1, Math.min(50, (Number(draft) || 1) + (event.key === 'ArrowUp' ? 1 : -1))))) }
        }} /><Button size="sm" variant="primary" disabled={disabled || !validDraft} onClick={applyCustom}>{t('sourcingApply')}</Button></div>
      </div>
    </ui.Menu>
  }

  function CandidateImage({ src, t, pending, alt = '' }: { src?: string | undefined; t: WorkbenchText; pending?: boolean; alt?: string }) {
    const [failed, setFailed] = React.useState<string>()
    return <div className="vc-sourcing-image">
      {src && failed !== src ? <img src={src} alt={alt} loading="lazy" decoding="async" referrerPolicy="no-referrer" onError={() => setFailed(src)} />
        : <div className="vc-sourcing-image-empty">{pending ? <StateDot state="ongoing" aria-label={t('sourcingPending')} /> : <small>{t('sourcingImageUnavailable')}</small>}</div>}
    </div>
  }

  function Attribution({ candidate, t, source = false }: { candidate: SourcingCandidate; t: WorkbenchText; source?: boolean }) {
    const profileHref = attributionUrl(candidate.photographerUrl), photoHref = attributionUrl(candidate.photoUrl)
    const credit = candidate.photographer && withValue(t, 'sourcingPhotoBy', candidate.photographer, 'name')
    if (!credit && !(source && photoHref)) return null
    return <div className="vc-sourcing-credit">
      {credit && (profileHref ? <a href={profileHref} target="_blank" rel="noreferrer">{credit}</a> : <span>{credit}</span>)}
      {source && photoHref && <a href={photoHref} target="_blank" rel="noreferrer">{t('sourcingOpenSource')}</a>}
    </div>
  }

  function CandidateCard({ candidate, inspected, selected, disabled, running, t, inspectorId, selectionMode, canSelectAny, onContextSelect, onInspect, onSelect, onRelated, onAccept }: {
    selectionMode: boolean; canSelectAny: boolean; onContextSelect(): void
    candidate: SourcingCandidate; inspected: boolean; selected: boolean; disabled: boolean; running: boolean; t: WorkbenchText; inspectorId: string
    onInspect(trigger: HTMLButtonElement): void; onSelect(checked: boolean): void; onRelated(candidate: SourcingCandidate): void; onAccept(candidate: SourcingCandidate): void
  }) {
    const showFooter = (candidate.status === 'passed' && selectionMode) || candidate.status !== 'passed' || (!running && candidate.status === 'passed' && !!candidate.canFindRelated) || (!running && canAcceptStyle(candidate))
    return <li className="vc-sourcing-candidate" data-inspected={inspected || undefined} data-selected={selected || undefined} onContextMenu={event => {
      if (disabled || (candidate.status !== 'passed' && (!canSelectAny || selectionMode))) return
      event.preventDefault(); onContextSelect()
    }}>
      <button type="button" className="vc-sourcing-candidate-open" aria-label={withValue(t, 'sourcingInspect', candidate.name, 'name')} aria-controls={inspectorId} aria-pressed={inspected} onClick={event => onInspect(event.currentTarget)}>
        <CandidateImage src={candidate.preview} t={t} pending={candidate.status === 'pending'} />
        <span className="vc-sourcing-candidate-name" title={candidate.name}>{candidate.name}</span>
      </button>
      <div className="vc-sourcing-candidate-meta">
        <Tag tone={candidateTones[candidate.status]}>{t(candidateLabels[candidate.status])}</Tag>
        {candidate.review?.adaptation && <PotentialTag potential={candidate.review.adaptation.potential} t={t} />}
        {candidate.retrievalSource && <span className="vc-sourcing-source-note">{t(retrievalLabels[candidate.retrievalSource])}</span>}
      </div>
      {showFooter && <footer className="vc-sourcing-candidate-footer">
        {candidate.status === 'passed' ? selectionMode && <Checkbox checked={selected} onChange={onSelect} disabled={disabled} label={t('sourcingSelectLabel')} title={withValue(t, 'sourcingSelect', candidate.name, 'name')} className="vc-sourcing-candidate-check" />
          : <Button size="sm" variant="ghost" aria-label={`${t('sourcingDetails')} · ${candidate.name}`} aria-controls={inspectorId} onClick={event => onInspect(event.currentTarget)}>{t('sourcingDetails')}</Button>}
        {!running && candidate.status === 'passed' && candidate.canFindRelated && <Button size="sm" variant="ghost" disabled={disabled} onClick={() => onRelated(candidate)}>{t('sourcingFindSimilar')}</Button>}
        {!running && canAcceptStyle(candidate) && <Button size="sm" variant="ghost" disabled={disabled} onClick={() => onAccept(candidate)}>{t('sourcingAcceptStyle')}</Button>}
      </footer>}
    </li>
  }

  function Inspector({ open, width, maxWidth, dragging, onWidthChange, onDraggingChange, candidate, runs, runsError, loading, selectedRunId, runningCount, t, pending, running, id, heading, onClose, onBackToSessions, onSelectRun, onStopRun, onDeleteRun, onRetryRuns, onAccept, onRelated }: {
    width: number; maxWidth: number; dragging: boolean; onWidthChange(width: number): void; onDraggingChange(dragging: boolean): void
    open: boolean; candidate: SourcingCandidate | undefined; runs: readonly SourcingRun[]; runsError: boolean; loading: boolean
    selectedRunId: SourcingRun['id'] | undefined; runningCount: number; t: WorkbenchText; pending: string | undefined; running: boolean; id: string
    heading: import('react').Ref<HTMLHeadingElement>; onClose(): void; onBackToSessions(): void; onSelectRun(run: SourcingRun): void
    onStopRun(run: SourcingRun): void; onDeleteRun(run: SourcingRun): void; onRetryRuns(): void
    onAccept(candidate: SourcingCandidate): void; onRelated(candidate: SourcingCandidate): void
  }) {
    const asideRef = React.useRef<HTMLElement>(null)
    const dragCleanup = React.useRef<(() => void) | null>(null)
    React.useLayoutEffect(() => { if (asideRef.current) asideRef.current.inert = !open }, [open])
    React.useEffect(() => () => dragCleanup.current?.(), [])
    function resize(value: number) { const next = Math.max(INSPECTOR_MIN, Math.min(maxWidth, value)); onWidthChange(next); return next }
    function startResize(event: import('react').PointerEvent<HTMLDivElement>) {
      if (event.button !== 0 || dragCleanup.current) return
      event.preventDefault()
      const element = event.currentTarget, pointerId = event.pointerId, startX = event.clientX, startWidth = width
      let latestWidth = width
      if (typeof element.setPointerCapture === 'function') element.setPointerCapture(pointerId)
      onDraggingChange(true)
      const move = (next: PointerEvent) => { if (next.pointerId === pointerId) latestWidth = resize(startWidth + startX - next.clientX) }
      const finish = () => {
        window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', end); window.removeEventListener('pointercancel', cancel)
        if (typeof element.hasPointerCapture === 'function' && element.hasPointerCapture(pointerId)) element.releasePointerCapture(pointerId)
        dragCleanup.current = null; onDraggingChange(false); writeInspectorWidth(latestWidth)
      }
      const end = (next: PointerEvent) => { if (next.pointerId === pointerId) { move(next); finish() } }
      const cancel = (next: PointerEvent) => { if (next.pointerId === pointerId) finish() }
      dragCleanup.current = finish
      window.addEventListener('pointermove', move); window.addEventListener('pointerup', end); window.addEventListener('pointercancel', cancel)
    }
    return <aside ref={asideRef} id={id} className="vc-sourcing-inspector" data-open={open} aria-hidden={!open} aria-labelledby={`${id}-heading`}>
      <div className="vc-sourcing-inspector-resizer" role="separator" aria-orientation="vertical" aria-label={t('sourcingResizeSidebar')} aria-valuemin={INSPECTOR_MIN} aria-valuemax={maxWidth} aria-valuenow={width} tabIndex={open ? 0 : -1} data-dragging={dragging || undefined} onPointerDown={startResize} onKeyDown={event => {
        if (!['ArrowLeft', 'ArrowRight', 'Home'].includes(event.key)) return
        event.preventDefault(); writeInspectorWidth(resize(event.key === 'Home' ? INSPECTOR_DEFAULT : width + (event.key === 'ArrowLeft' ? 16 : -16)))
      }} />
      <div className="vc-sourcing-inspector-inner">
      <div className="vc-sourcing-inspector-head">
        {candidate && <Button size="sm" variant="ghost" onClick={onBackToSessions}><ui.IconChevronLeftOutlineRegular size={14} />{t('sourcingBackToSessions')}</Button>}
        <h3 ref={heading} id={`${id}-heading`} tabIndex={-1}>{t(candidate ? 'sourcingInspector' : 'sourcingSessions')}</h3>
        {!candidate && runningCount > 0 && <span className="vc-sourcing-running-count" role="status">{withValue(t, 'sourcingRunningCount', runningCount, 'count')}</span>}
        <Button size="sm" variant="ghost" className="vc-sourcing-inspector-close" aria-label={t('sourcingHideSidebar')} title={t('sourcingHideSidebar')} onClick={onClose}><ui.IconCloseOutlineRegular size={16} /></Button>
      </div>
      <div className="vc-sourcing-inspector-body">
        {candidate ? <React.Fragment>
          <div className="vc-sourcing-inspector-stage">
            <CandidateImage key={candidate.id} src={candidate.reviewImage ?? candidate.preview} t={t} pending={candidate.status === 'pending'} />
          </div>
          <div className="vc-sourcing-row vc-sourcing-inspector-summary"><h4>{candidate.name}</h4><Tag tone={candidateTones[candidate.status]}>{t(candidateLabels[candidate.status])}</Tag></div>
          <Attribution candidate={candidate} t={t} source />
          {candidate.retrievalSource && <div className="vc-sourcing-row"><Tag tone="neutral">{t(retrievalLabels[candidate.retrievalSource])}</Tag></div>}
          {candidate.reviewStage && <div className="vc-sourcing-row vc-sourcing-inspector-stage-tag"><span>{t('sourcingStage')}</span><Tag tone="neutral">{t(sourcingStageLabels[candidate.reviewStage])}</Tag></div>}
          {candidate.issue && <p className="vc-notice" role="status">{t('sourcingCandidateError')}</p>}
          {candidate.review ? <dl className="vc-sourcing-evidence">
            {sourcingRuleIds.map(rule => {
              const observation = candidate.review?.policy[rule]
              return observation && <div key={rule}><dt><span>{rule} · {t(`sourcingRule${rule}`)}</span><Tag tone={decisionTones[observation.decision]}>{t(decisionLabels[observation.decision])}</Tag></dt><dd>{observation.evidence}</dd></div>
            })}
            {candidate.review.adaptation && <div>
              <dt><span>{t('sourcingPotential')}</span><PotentialTag potential={candidate.review.adaptation.potential} t={t} /></dt>
              <dd>{candidate.review.adaptation.hint}</dd>
            </div>}
            <div><dt><span>{t('sourcingStyleEvidence')}</span><Tag tone={decisionTones[candidate.review.style.decision]}>{t(decisionLabels[candidate.review.style.decision])}</Tag></dt><dd>{candidate.review.style.evidence}</dd></div>
          </dl> : <p className="vc-sourcing-muted">{t('sourcingNoEvidence')}</p>}
          {candidate.styleAccepted && <p className="vc-sourcing-accepted">{t('sourcingStyleAccepted')}</p>}
          {!running && candidate.status === 'passed' && candidate.canFindRelated && <Button variant="outline" disabled={pending !== undefined} aria-busy={pending === 'related'} onClick={() => onRelated(candidate)}>{t('sourcingFindSimilar')}</Button>}
          {!running && canAcceptStyle(candidate) && <Button variant="outline" disabled={pending !== undefined} aria-busy={pending === 'accept'} onClick={() => onAccept(candidate)}>{pending === 'accept' && <StateDot state="ongoing" />}{t('sourcingAcceptStyle')}</Button>}
        </React.Fragment> : <React.Fragment>
          {runsError && <div className="vc-notice vc-sourcing-row" role="alert">{t('sourcingRunLoadError')}<Button size="sm" onClick={onRetryRuns}>{t('retry')}</Button></div>}
          {runs.length > 0 ? <ul className="vc-sourcing-session-list" aria-label={t('sourcingSessions')}>{runs.map(item => {
            const passedCount = item.candidates.filter(candidate => candidate.status === 'passed').length
            return <li key={item.id} className="vc-sourcing-session-item" data-active={item.id === selectedRunId || undefined} data-status={item.status}>
              <button type="button" className="vc-sourcing-session-open" aria-pressed={item.id === selectedRunId} onClick={() => onSelectRun(item)}>
                <span className="vc-sourcing-session-head"><span role="img" aria-label={t(runLabels[item.status])}><StateDot state={runDotStates[item.status]} /></span><span className="vc-sourcing-session-skill">{item.skill.criteria.name}</span>
                  <span className="vc-sourcing-session-progress">{item.targetPassedCount === undefined ? withValue(t, 'sourcingSessionPassedCount', passedCount, 'count') : `${passedCount}/${item.targetPassedCount}`}</span>
                </span>
                <span className="vc-sourcing-session-query" title={item.query}>{item.query}</span>
                <span className="vc-sourcing-session-meta"><span>{t(item.searchMode ? searchModeLabels[item.searchMode] : modeLabels[item.mode])}</span><time dateTime={item.createdAt}>{new Date(item.createdAt).toLocaleString(undefined, { dateStyle: 'short', timeStyle: 'short' })}</time></span>
              </button>
              {item.status === 'running' ? <Button className="vc-sourcing-session-action" size="sm" variant="ghost" disabled={pending !== undefined} aria-label={`${t('sourcingStop')} · ${item.query}`} onClick={() => onStopRun(item)}>{t('sourcingStop')}</Button>
                : <Button className="vc-sourcing-session-action" size="sm" variant="ghost" disabled={pending !== undefined} aria-label={`${t('sourcingDeleteRun')} · ${item.query}`} onClick={() => onDeleteRun(item)}>{t('sourcingDeleteRun')}</Button>}
            </li>
          })}</ul> : loading ? <div className="vc-empty" role="status" aria-label={t('workbenchLoading')}><StateDot state="ongoing" /></div>
            : !runsError && <div className="vc-sourcing-session-empty"><p>{t('sourcingNoRuns')}</p><p className="vc-sourcing-muted">{t('sourcingSessionEmptyHint')}</p></div>}
        </React.Fragment>}
      </div>
      </div>
    </aside>
  }

  function SourcingWorkspace({ view, actions, refreshKey, t, onEditSkills, onSearch, onHandoff }: {
    view: 'search' | 'skills' | 'hidden'; actions: WorkbenchActions; refreshKey: number; t: WorkbenchText;
    onEditSkills(): void; onSearch(): void; onHandoff(runId: string): void
  }) {
    const invoke = actions.directCrop
    const [skillsView, setSkillsView] = React.useState<z.infer<typeof skillsViewSchema>>()
    const [runsView, setRunsView] = React.useState<z.infer<typeof runsViewSchema>>()
    const [skillsError, setSkillsError] = React.useState(false)
    const [runsError, setRunsError] = React.useState(false)
    const [skillsRefresh, setSkillsRefresh] = React.useState(0)
    const [runsRefresh, setRunsRefresh] = React.useState(0)
    const [pollRefresh, setPollRefresh] = React.useState(0)
    const [pollError, setPollError] = React.useState(false)
    const [error, setError] = React.useState<TextKey>()
    const [pending, setPending] = React.useState<string>()
    const [skillId, setSkillId] = React.useState<SourcingSkill['id']>()
    const [phrase, setPhrase] = React.useState<string>()
    const [searchMode, setSearchMode] = React.useState<SourcingSearchMode>('hybrid')
    const [seedImageId, setSeedImageId] = React.useState('')
    const [orientation, setOrientation] = React.useState<SourcingOrientation>('portrait')
    const [targetPassedCount, setTargetPassedCount] = React.useState('10')
    const [allowDuplicates, setAllowDuplicates] = React.useState(false)
    const [historyNotice, setHistoryNotice] = React.useState<{ name: string; cleared: number }>()
    const [runId, setRunId] = React.useState<SourcingRun['id']>()
    const [filter, setFilter] = React.useState<Filter>('all')
    const [potentialFilter, setPotentialFilter] = React.useState<typeof potentialFilters[number]>('all')
    const [inspectorOpen, setInspectorOpen] = React.useState(true)
    const [inspectorWidth, setInspectorWidth] = React.useState(readInspectorWidth)
    const [inspectorDragging, setInspectorDragging] = React.useState(false)
    const [selectionMode, setSelectionMode] = React.useState(false)
    const searchPageRef = React.useRef<HTMLDivElement>(null)
    const pageWidth = searchPageRef.current?.getBoundingClientRect().width ?? 0
    const maxInspectorWidth = pageWidth > 0 ? Math.min(INSPECTOR_MAX, Math.max(280, Math.floor(pageWidth - 360))) : INSPECTOR_MAX
    const [inspectedId, setInspectedId] = React.useState<CandidateId>()
    const [selected, setSelected] = React.useState<ReadonlySet<CandidateId>>(new Set())
    const [confirmation, setConfirmation] = React.useState<Confirmation>()
    const active = React.useRef<AbortController | null>(null)
    const readController = React.useRef<AbortController | null>(null)
    const startRetry = React.useRef<RetryKey | undefined>(undefined)
    const handoffRetry = React.useRef<RetryKey | undefined>(undefined)
    const inspectorToggle = React.useRef<HTMLButtonElement>(null)
    const inspectorHeading = React.useRef<HTMLHeadingElement>(null)
    const inspectorId = React.useId()
    const statusTabsId = React.useId()
    const resultsPanelId = `${statusTabsId}-results`
    const searchActive = view === 'search', sourcingActive = view !== 'hidden'
    const skill = skillsView?.skills.find(item => item.id === skillId) ?? skillsView?.skills[0]
    const positiveSamples = (skill?.samples.filter(sample => sample.role === 'positive') ?? []).sort((a, b) => sampleGradeOrder[a.grade ?? 'ungraded'] - sampleGradeOrder[b.grade ?? 'ungraded'])
    const selectedSeed = positiveSamples.some(sample => sample.imageId === seedImageId) ? seedImageId : ''
    const missingVisualSample = searchMode === 'visual' && !positiveSamples.length
    const query = phrase ?? skill?.criteria.queries[0] ?? ''
    const run = runsView?.runs.find(item => item.id === runId) ?? runsView?.runs[0]
    const currentRunId = run?.id
    const runStatus = run?.status
    const inspected = run?.candidates.find(candidate => candidate.id === inspectedId)
    const passed = run?.candidates.filter(candidate => candidate.status === 'passed') ?? []
    const selectedIds = passed.filter(candidate => selected.has(candidate.id)).map(candidate => candidate.id)
    const showSelection = selectionMode || selectedIds.length > 0
    const pollInterval = runsView?.pollIntervalMs
    const runningCount = runsView?.runs.filter(item => item.status === 'running').length ?? 0

    React.useEffect(() => () => { active.current?.abort(); readController.current?.abort() }, [])
    React.useEffect(() => {
      if (!sourcingActive) return
      const controller = new AbortController()
      void (async () => {
        try {
          const result = skillsViewSchema.parse(await invoke('sourcing-skills-list', {}, controller.signal))
          if (!controller.signal.aborted) { setSkillsView(result); setSkillsError(false) }
        } catch (failure) {
          if (!controller.signal.aborted) setSkillsError(true)
        }
      })()
      return () => controller.abort()
    }, [invoke, sourcingActive, refreshKey, skillsRefresh])

    React.useEffect(() => {
      if (!searchActive) return
      const controller = new AbortController()
      void (async () => {
        try {
          const result = runsViewSchema.parse(await invoke('sourcing-runs-list', {}, controller.signal))
          if (!controller.signal.aborted) { setRunsView(result); setRunsError(false) }
        } catch (failure) {
          if (!controller.signal.aborted) setRunsError(true)
        }
      })()
      return () => controller.abort()
    }, [invoke, searchActive, refreshKey, runsRefresh])

    function updateRun(updated: SourcingRun) {
      setRunsView(current => current && { ...current, runs: current.runs.some(item => item.id === updated.id) ? current.runs.map(item => item.id === updated.id ? updated : item) : [updated, ...current.runs] })
    }

    React.useEffect(() => {
      if (!searchActive || !runningCount || pending || pollInterval === undefined) return
      const controller = new AbortController()
      let timer: ReturnType<typeof setTimeout>
      const tick = async () => {
        try {
          const result = runsViewSchema.parse(await invoke('sourcing-runs-list', {}, controller.signal))
          if (controller.signal.aborted) return
          setRunsView(result)
          setRunsError(false)
          setPollError(false)
          if (result.runs.some(item => item.status === 'running')) timer = setTimeout(() => { void tick() }, result.pollIntervalMs)
        } catch (failure) {
          if (!controller.signal.aborted) setPollError(true)
        }
      }
      timer = setTimeout(() => { void tick() }, pollInterval)
      return () => { clearTimeout(timer); controller.abort() }
    }, [invoke, searchActive, runningCount, pending, pollInterval, pollRefresh])

    async function perform(operation: string, fallback: TextKey, work: (signal: AbortSignal) => Promise<void>) {
      if (active.current) return
      readController.current?.abort()
      readController.current = null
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

    function selectRun(id?: SourcingRun['id']) {
      readController.current?.abort()
      readController.current = null
      setRunId(id)
      setFilter('all')
      setPotentialFilter('all')
      setSelected(new Set())
      setSelectionMode(false)
      setInspectedId(undefined)
      setPollError(false)
    }

    async function readRun(id: SourcingRun['id']) {
      readController.current?.abort()
      const controller = new AbortController()
      readController.current = controller
      try {
        const result = runReadSchema.parse(await invoke('sourcing-run-read', { id }, controller.signal))
        if (controller.signal.aborted) return
        updateRun(result.run)
        setPollError(false)
      } catch (failure) {
        if (!controller.signal.aborted) setPollError(true)
      } finally {
        if (readController.current === controller) readController.current = null
      }
    }

    function handleSelectRun(target: SourcingRun) {
      selectRun(target.id)
      void readRun(target.id)
    }

    const working = pending !== undefined
    const canStart = !!runsView && !!skill && !!query.trim() && !working && !missingVisualSample
    async function startRun() {
      if (!canStart || !skill) return
      setHistoryNotice(undefined)
      await perform('start', 'sourcingRunStartError', async signal => {
        const args = { skillId: skill.id, query: query.trim(), mode: 'unsplash-api', orientation, searchMode, ...(allowDuplicates ? { allowDuplicates: true } : {}), ...(targetPassedCount ? { targetPassedCount: Number(targetPassedCount) } : {}), ...(searchMode !== 'keyword' && selectedSeed ? { seedImageId: selectedSeed } : {}) }
        const retry = operationId(startRetry.current, args)
        startRetry.current = retry
        const result = runReadSchema.parse(await invoke('sourcing-run-start', { ...args, operationId: retry.operationId }, signal))
        signal.throwIfAborted()
        updateRun(result.run)
        selectRun(result.run.id)
        startRetry.current = undefined
      })
    }

    async function runAction(operation: 'more' | 'stop' | 'accept' | 'related', candidate?: SourcingCandidate, targetRun = run) {
      if (!targetRun || ((operation === 'accept' || operation === 'related') && targetRun.status === 'running')) return
      const args = { id: targetRun.id, ...(candidate ? { candidateId: candidate.id } : {}) }
      const route = operation === 'accept' ? 'sourcing-candidate-decide' : `sourcing-run-${operation}`
      await perform(operation, 'sourcingRunActionError', async signal => {
        const result = runReadSchema.parse(await invoke(route, args, signal))
        signal.throwIfAborted()
        updateRun(result.run)
      })
    }

    async function confirm() {
      if (!confirmation) return
      if (confirmation.kind === 'reset-history') {
        const target = confirmation.skill
        setHistoryNotice(undefined)
        await perform('reset-history', 'sourcingResetHistoryError', async signal => {
          const result = z.object({ reset: z.literal(true), cleared: z.number().int().nonnegative() }).parse(await invoke('sourcing-skill-reset-history', { id: target.id }, signal))
          signal.throwIfAborted()
          setHistoryNotice({ name: target.criteria.name, cleared: result.cleared })
          setConfirmation(undefined)
        })
        return
      }
      const { run: target } = confirmation
      await perform('confirm', confirmation.kind === 'delete' ? 'sourcingRunActionError' : 'sourcingHandoffError', async signal => {
        if (confirmation.kind === 'delete') {
          await invoke('sourcing-run-delete', { id: target.id }, signal)
          signal.throwIfAborted()
          setRunsView(current => current && { ...current, runs: current.runs.filter(item => item.id !== target.id) })
          if (target.id === currentRunId) selectRun()
        } else {
          if (!confirmation.name.trim()) return
          const args = { id: target.id, name: confirmation.name.trim(), candidateIds: confirmation.candidateIds }
          const retry = operationId(handoffRetry.current, args)
          handoffRetry.current = retry
          try {
            const receipt = sourcingHandoffSchema.parse(await invoke('sourcing-handoff-crop', { ...args, operationId: retry.operationId }, signal))
            signal.throwIfAborted()
            handoffRetry.current = undefined
            setSelected(new Set())
            setSelectionMode(false)
            onHandoff(receipt.runId)
          } catch (failure) {
            if (!signal.aborted) {
              try {
                const result = runReadSchema.parse(await invoke('sourcing-run-read', { id: target.id }, signal))
                if (!signal.aborted) updateRun(result.run)
              } catch (refreshFailure) {
                if (!signal.aborted) setPollError(true)
              }
            }
            throw failure
          }
        }
        setConfirmation(undefined)
      })
    }

    function openInspector(candidate?: SourcingCandidate) {
      setInspectedId(candidate?.id)
      setInspectorOpen(true)
      requestAnimationFrame(() => inspectorHeading.current?.focus())
    }

    function backToSessions() {
      setInspectedId(undefined)
      inspectorHeading.current?.focus()
    }

    function closeInspector() {
      setInspectorOpen(false)
      setInspectedId(undefined)
      inspectorToggle.current?.focus()
    }

    function updateSelection(id: CandidateId, checked: boolean) {
      setSelected(previous => {
        const next = new Set(previous)
        if (checked) next.add(id)
        else next.delete(id)
        return next
      })
    }

    function handleCardContextSelect(candidate: SourcingCandidate) {
      setSelectionMode(true)
      if (candidate.status === 'passed') updateSelection(candidate.id, !selected.has(candidate.id))
    }

    function updateSkill(saved: SourcingSkill) {
      if (saved.id === skill?.id && !saved.samples.some(sample => sample.role === 'positive' && sample.imageId === seedImageId)) setSeedImageId('')
      setSkillsView(current => current && { ...current, skills: current.skills.some(item => item.id === saved.id) ? current.skills.map(item => item.id === saved.id ? saved : item) : [...current.skills, saved] })
    }

    const candidates = run?.candidates ?? []
    const forStatus = candidates.filter(candidate => filter === 'all' || candidate.status === filter)
    const forPotential = candidates.filter(candidate => potentialFilter === 'all' || candidate.review?.adaptation?.potential === potentialFilter)
    const visibleCandidates = forPotential.filter(candidate => filter === 'all' || candidate.status === filter)
    const statusItem = (key: Filter) => ({ value: key, id: `${statusTabsId}-${key}`, panelId: resultsPanelId, label: <React.Fragment>{t(candidateLabels[key])} <span className="vc-sourcing-count">{key === 'all' ? forPotential.length : forPotential.filter(candidate => candidate.status === key).length}</span></React.Fragment> })
    const statusItems: [ReturnType<typeof statusItem>, ...ReturnType<typeof statusItem>[]] = [statusItem('all'), ...filters.filter((key): key is Exclude<Filter, 'all'> => key !== 'all' && (key === 'pending' ? runStatus === 'running' || filter === key || candidates.some(candidate => candidate.status === key) : key === 'error' ? filter === key || candidates.some(candidate => candidate.status === key) : true)).map(statusItem)]
    const closeConfirmation = () => { if (!working) { setConfirmation(undefined); setError(undefined) } }

    return <React.Fragment>
      <div ref={searchPageRef} className="vc-sourcing-search-page" data-inspector-open={inspectorOpen} data-dragging={inspectorDragging || undefined} style={{ '--vc-sourcing-inspector': `${inspectorWidth}px` } as import('react').CSSProperties} hidden={view !== 'search'}>
        <div className="vc-sourcing-page vc-sourcing-search">
          <header className="vc-sourcing-topbar">
            <div className="vc-sourcing-heading"><h2>{t('sourcingSearch')}</h2></div>
            <div className="vc-sourcing-topbar-actions">
              <Button size="sm" variant="ghost" onClick={onEditSkills}><ui.IconSkillOutlineRegular size={14} />{t('sourcingEditSkills')}</Button>
              <Button ref={inspectorToggle} className="vc-sourcing-inspector-toggle" size="sm" variant="ghost" aria-controls={inspectorId} aria-expanded={inspectorOpen}
                title={t(inspectorOpen ? 'sourcingHideSidebar' : 'sourcingShowSidebar')} onClick={() => inspectorOpen ? closeInspector() : openInspector()}>
                <ui.IconPanelLeftOutlineRegular size={14} className="vc-sourcing-panel-icon" />{t('sourcingSessions')}
              </Button>
            </div>
          </header>
          <form className="vc-sourcing-command" onSubmit={event => { event.preventDefault(); void startRun() }}>
             <div className="vc-sourcing-command-input-row">
                <Input className="vc-sourcing-command-input" icon={<ui.IconSearchOutlineRegular size={16} />} type="search" required maxLength={160}
                  aria-label={t('sourcingQuery')} placeholder={t('sourcingQueryPlaceholder')}
                  value={query} disabled={working} onChange={event => setPhrase(event.target.value)} />
                <Button className="vc-sourcing-command-submit" type="submit" variant="primary" disabled={!canStart} aria-busy={pending === 'start'}>{pending === 'start' ? <StateDot state="ongoing" /> : <ui.IconSearchOutlineRegular size={16} />}{t('sourcingStart')}</Button>
              </div>
             <div className="vc-sourcing-command-head">
              <div className="vc-sourcing-command-options">
              <div className="vc-sourcing-skill-picker">
                <span className="vc-sourcing-skill-label"><ui.IconSkillOutlineRegular size={14} />{t('sourcingSkill')}</span>
                <SelectField label={t('sourcingSkill')} value={skill?.id ?? ''} disabled={working || !skillsView?.skills.length} options={skillsView?.skills.map(item => ({ value: item.id, label: item.criteria.name })) ?? []}
                  onChange={id => { setSkillId(skillsView?.skills.find(item => item.id === id)?.id); setPhrase(undefined); setSeedImageId(''); setHistoryNotice(undefined) }} matchAnchorWidth />
              </div>
              <React.Fragment>
                <div className="vc-sourcing-search-mode-picker">
                  <SelectField label={t('sourcingSearchMode')} value={searchMode} disabled={working}
                    options={sourcingSearchModeSchema.options.map(value => ({ value, label: t(searchModeLabels[value]) }))}
                    onChange={value => setSearchMode(sourcingSearchModeSchema.parse(value))} matchAnchorWidth />
                </div>
                {searchMode !== 'keyword' && <div className="vc-sourcing-seed-picker">
                  <span className="vc-sourcing-skill-label">{t('sourcingSeedSample')}</span>
                  <SelectField label={t('sourcingSeedSample')} value={selectedSeed} disabled={working || !positiveSamples.length}
                    options={[{ value: '', label: t('sourcingSeedAutomatic') }, ...positiveSamples.map(sample => ({ value: sample.imageId, label: `${sample.grade ?? t('sourcingSampleUngraded')} · ${sample.name}` }))]}
                    onChange={setSeedImageId} menuClassName="vc-sourcing-seed-menu" matchAnchorWidth />
                </div>}
              <div className="vc-sourcing-orientation-picker">
                <SelectField label={t('sourcingOrientation')} value={orientation} disabled={working}
                  options={(['portrait', 'any', 'landscape', 'squarish'] as const).map(value => ({ value, label: t(orientationLabels[value]) }))}
                  onChange={value => setOrientation(sourcingOrientationSchema.parse(value))} matchAnchorWidth />
              </div>
             <div className="vc-sourcing-target-picker">
                <TargetCountField value={targetPassedCount} disabled={working} t={t} onChange={setTargetPassedCount} />
              </div></React.Fragment>
               <div className="vc-sourcing-dedup-controls">
                 <Checkbox checked={allowDuplicates} disabled={working} onChange={setAllowDuplicates} label={t('sourcingAllowDuplicates')} />
                 <Button type="button" size="sm" variant="ghost" disabled={working || !skill} title={t('sourcingResetHistory')} aria-label={t('sourcingResetHistory')} onClick={() => { if (skill) { setError(undefined); setConfirmation({ kind: 'reset-history', skill }) } }}>{t('sourcingResetHistoryShort')}</Button>
               </div>
              </div>
            </div>
             <div className="vc-sourcing-command-body">
               {missingVisualSample && <p className="vc-notice" role="status">{t('sourcingVisualNeedsSample')}</p>}
             </div>
           </form>
          {run && <section className="vc-sourcing-run-strip" aria-label={run.query}>
            <div className="vc-sourcing-run-meta">
              <StateDot state={runDotStates[run.status]} /><span className="vc-sourcing-run-status">{t(runLabels[run.status])}</span>
             {run.targetPassedCount !== undefined && <span className="vc-sourcing-target-progress" role="status">{t(run.status === 'complete' ? passed.length >= run.targetPassedCount ? 'sourcingTargetReached' : 'sourcingTargetLimit' : 'sourcingTargetProgress').replace('{passed}', String(passed.length)).replace('{target}', String(run.targetPassedCount))}</span>}
              <span className="vc-sourcing-run-sep" aria-hidden="true">·</span><span>{run.skill.criteria.name}</span><Tag tone="neutral">{t(modeLabels[run.mode])}</Tag>
              {run.searchMode && <Tag tone="neutral">{t(searchModeLabels[run.searchMode])}</Tag>}
               {(run.skippedDuplicateCount ?? 0) > 0 && <Tag className="vc-sourcing-skipped-tag" tone="neutral">{withValue(t, 'sourcingSkippedDuplicates', run.skippedDuplicateCount ?? 0, 'count')}</Tag>}
               {run.allowDuplicates && <Tag tone="neutral">{t('sourcingAllowDuplicatesBadge')}</Tag>}
            </div>
             <div className="vc-sourcing-row vc-sourcing-selection" title={!showSelection && passed.length > 0 ? t('sourcingSelectHint') : undefined}>
                <small role="status">{withValue(t, 'sourcingSelected', selectedIds.length, 'count')}</small>
                <Button size="sm" variant="ghost" disabled={working || !passed.length || selectedIds.length === passed.length} onClick={() => { setSelectionMode(true); setSelected(new Set(passed.map(candidate => candidate.id))) }}>{t('sourcingSelectPassed')}</Button>
                {selectedIds.length > 0 && <Button size="sm" variant="ghost" disabled={working} onClick={() => { setSelected(new Set()); setSelectionMode(false) }}>{t('sourcingClearSelection')}</Button>}
                <Button size="sm" variant="primary" disabled={working || run.status === 'running' || !selectedIds.length} onClick={() => { setError(undefined); setConfirmation({ kind: 'handoff', run, candidateIds: selectedIds, name: run.query }) }}>{t('sourcingCreateBatch')}</Button>
                {selectionMode && !selectedIds.length && <Button size="sm" variant="ghost" disabled={working} onClick={() => setSelectionMode(false)}>{t('sourcingExitSelection')}</Button>}
              </div>
            <div className="vc-sourcing-row vc-sourcing-run-actions">
              {run.hasMore && run.status === 'complete' && <Button size="sm" variant="outline" disabled={working} onClick={() => { void runAction('more') }}>{t('sourcingMore')}</Button>}
              {run.status === 'running' ? <Button size="sm" variant="outline" disabled={working} onClick={() => { void runAction('stop') }}>{t('sourcingStop')}</Button>
                : <Button size="sm" variant="ghost" disabled={working} onClick={() => { setError(undefined); setConfirmation({ kind: 'delete', run }) }}>{t('sourcingDeleteRun')}</Button>}
            </div>
          </section>}
          {run?.retrievalNotice && <p className="vc-notice" role="status">{t(retrievalNoticeLabels[run.retrievalNotice])}</p>}
          {run?.issue && <p className="vc-notice" role="status">{t('sourcingRunIssue')}</p>}
          {run && pollError && <div className="vc-notice vc-sourcing-row" role="alert">{t('sourcingRunReadError')}<Button size="sm" disabled={working} onClick={() => { if (runningCount) setPollRefresh(value => value + 1); void readRun(run.id) }}>{t('retry')}</Button></div>}
          {skillsError && <div className="vc-notice vc-sourcing-row" role="alert">{t('sourcingSkillReadError')}<Button size="sm" onClick={() => setSkillsRefresh(value => value + 1)}>{t('retry')}</Button></div>}
          {runsError && <div className="vc-notice vc-sourcing-row" role="alert">{t('sourcingRunLoadError')}<Button size="sm" onClick={() => setRunsRefresh(value => value + 1)}>{t('retry')}</Button></div>}
          {historyNotice && <p className="vc-notice" role="status">{t(historyNotice.cleared ? 'sourcingResetHistoryDone' : 'sourcingResetHistoryEmpty').replace('{count}', String(historyNotice.cleared)).replace('{name}', () => historyNotice.name)}</p>}
           {error && !confirmation && <p className="vc-notice" role="alert">{t(error)}</p>}
          <section className="vc-sourcing-stack vc-sourcing-results" aria-label={t('sourcingResults')}>
            <div className="vc-sourcing-gallery-bar">
              <h3>{t('sourcingResults')}</h3>

            </div>
            {run && <div className="vc-sourcing-stack vc-sourcing-filter-bar">
              <SegmentedTabs className="vc-sourcing-status-tabs" variant="underline" size="sm" label={t('sourcingReviewStatus')} value={filter} onChange={setFilter} items={statusItems} />
             <div className="vc-sourcing-filters vc-sourcing-potential-filters" role="group" aria-label={t('sourcingPotential')}>{potentialFilters.map(key =>
               <Button key={key} size="sm" variant="ghost" aria-pressed={potentialFilter === key} onClick={() => setPotentialFilter(key)}>{t(potentialLabels[key])} <span className="vc-sourcing-count">{key === 'all' ? forStatus.length : forStatus.filter(candidate => candidate.review?.adaptation?.potential === key).length}</span></Button>)}</div>
            </div>}
            <div id={resultsPanelId} role="tabpanel" aria-labelledby={`${statusTabsId}-${filter}`}>
            {visibleCandidates.length ? <ul className="vc-sourcing-results-grid">{visibleCandidates.map(candidate => <CandidateCard key={candidate.id} candidate={candidate} selectionMode={showSelection} canSelectAny={passed.length > 0} onContextSelect={() => handleCardContextSelect(candidate)} t={t} inspectorId={inspectorId} inspected={inspected?.id === candidate.id} selected={selected.has(candidate.id)} disabled={working} running={runStatus === 'running'}
              onAccept={candidate => { void runAction('accept', candidate) }} onRelated={candidate => { void runAction('related', candidate) }} onInspect={() => openInspector(candidate)} onSelect={checked => updateSelection(candidate.id, checked)} />)}</ul>
              : <div className="vc-sourcing-empty"><span className="vc-sourcing-empty-icon" aria-hidden="true"><ui.IconSearchOutlineRegular size={20} /></span><p>{run && !run.candidates.length && run.status !== 'running' && (run.skippedDuplicateCount ?? 0) > 0 ? withValue(t, 'sourcingAllSkippedEmpty', run.skippedDuplicateCount ?? 0, 'count') : t(!run ? 'sourcingEmptySearch' : run.candidates.length ? 'sourcingNoMatches' : run.status === 'running' ? 'sourcingNoResults' : 'sourcingEmptyResults')}</p></div>}
                      </div>
</section>
        </div>
        <Inspector open={inspectorOpen} width={inspectorWidth} maxWidth={maxInspectorWidth} dragging={inspectorDragging} onWidthChange={setInspectorWidth} onDraggingChange={setInspectorDragging} candidate={inspected} runs={runsView?.runs ?? []} runsError={runsError} loading={!runsView && !runsError} selectedRunId={currentRunId} runningCount={runningCount}
          t={t} pending={pending} running={runStatus === 'running'} id={inspectorId} heading={inspectorHeading} onSelectRun={handleSelectRun}
          onStopRun={target => { void runAction('stop', undefined, target) }} onDeleteRun={target => { setError(undefined); setConfirmation({ kind: 'delete', run: target }) }} onRetryRuns={() => setRunsRefresh(value => value + 1)}
          onClose={closeInspector} onBackToSessions={backToSessions} onRelated={candidate => { void runAction('related', candidate) }} onAccept={candidate => { void runAction('accept', candidate) }} />
      </div>
      <div className="vc-sourcing-view" hidden={view !== 'skills'}>
        {skillsError && <div className="vc-notice vc-sourcing-row" role="alert">{t('sourcingSkillReadError')}<Button size="sm" onClick={() => setSkillsRefresh(value => value + 1)}>{t('retry')}</Button></div>}
        {skillsView ? <SourcingSkills skills={skillsView.skills} actions={actions} t={t} onChanged={updateSkill} onRefresh={() => setSkillsRefresh(value => value + 1)}
          onDeleted={id => setSkillsView(current => current && { ...current, skills: current.skills.filter(item => item.id !== id) })}
          onUseSkill={chosen => { setSkillId(chosen.id); setPhrase(undefined); setSeedImageId(''); setHistoryNotice(undefined); onSearch() }} />
          : !skillsError && <div className="vc-empty" role="status" aria-label={t('workbenchLoading')}><StateDot state="ongoing" /></div>}
      </div>
      {confirmation && view === 'search' && <Modal open title={t(confirmation.kind === 'reset-history' ? 'sourcingResetHistory' : confirmation.kind === 'delete' ? 'sourcingDeleteRun' : 'sourcingCreateBatch')} closeLabel={t('close')} onClose={closeConfirmation} footer={<div className="vc-sourcing-row">
        <Button variant="outline" disabled={working} data-modal-autofocus={confirmation.kind === 'reset-history' || undefined} onClick={closeConfirmation}>{t('cancel')}</Button>
        <Button variant="primary" disabled={working || (confirmation.kind === 'handoff' && !confirmation.name.trim())} onClick={() => { void confirm() }}>{working && <StateDot state="ongoing" />}{t(confirmation.kind === 'reset-history' ? 'sourcingResetHistory' : confirmation.kind === 'delete' ? 'sourcingDeleteRun' : 'sourcingCreateBatch')}</Button>
      </div>}>
        {confirmation.kind === 'reset-history' ? <p>{withValue(t, 'sourcingResetHistoryConfirm', confirmation.skill.criteria.name, 'name')}</p>
          : confirmation.kind === 'delete' ? <p>{withValue(t, 'sourcingDeleteRunConfirm', confirmation.run.query, 'name')}</p>
          : <div className="vc-sourcing-stack">
            <p>{withValue(t, 'sourcingBatchConfirm', confirmation.candidateIds.length, 'count')}</p>
            <label className="vc-sourcing-field">{t('sourcingBatchName')}<Input maxLength={160} value={confirmation.name} disabled={working} onChange={event => setConfirmation({ ...confirmation, name: event.target.value })} /></label>
          </div>}
        {error && <p role="alert">{t(error)}</p>}
      </Modal>}
    </React.Fragment>
  }

  return { SourcingWorkspace }
}
