/** @jsxRuntime classic */
/** @jsx React.createElement */
/** Finds, reviews, and hands off eligible images through the profile's sourcing operations. */
import * as z from 'zod'
import type { PropsRenderFactories } from '@deepseek-ai/dsh-client-ui-slots'
import { sharedPreviewLoader, type PreviewLease } from './preview-loader.ts'
import { sharedPreviewVisibility } from './preview-visibility.ts'
import { createPageVisibilityHook } from './page-visibility.ts'
import { createSourcingCardMotion, type SourcingCardMotion } from './sourcing-card-motion.ts'
import { createSourcingHistory } from './sourcing-history.tsx'
import { createSourcingExecution, sourcingExecutionOperationLabels } from './sourcing-execution.tsx'
import {
  sourcingHandoffSchema, sourcingOrientationSchema, sourcingPotentialSchema, sourcingRuleIds, sourcingRunSchema, sourcingSearchModeSchema, sourcingSkillSchema,
  type SourcingCandidate, type SourcingOrientation, type SourcingRun, type SourcingSearchMode, type SourcingSkill, type SourcingStatus,
} from '../shared/sourcing.ts'
import type { Json } from './contract.ts'
import { createSelectField } from './select-field.tsx'
import { createSourcingPotentialTag, sourcingPotentialLabels } from './sourcing-adaptation.tsx'
import { sourcingStageLabels } from './sourcing-policy.tsx'
import { createSourcingSkills, pickSourcingFiles, sourcingFailure } from './sourcing-skills.tsx'
import { safeResourcePath } from './store.ts'
import { createWallpaperImageViewer } from './wallpaper-image-viewer.tsx'
import type { WorkbenchActions } from './workbench.tsx'
import type { WorkbenchText } from './workbench-locale.ts'

/** Skills returned by the active profile. */
export const skillsViewSchema = z.object({ skills: z.array(sourcingSkillSchema), nextQueries: z.record(z.string(), z.string()).optional() })
const runsViewSchema = z.object({ runs: z.array(sourcingRunSchema), pollIntervalMs: z.number().int().positive() })
const runReadSchema = z.object({ run: sourcingRunSchema })
const filters = ['all', 'passed', 'low-clarity', 'blocked', 'style-rejected', 'needs-review', 'pending', 'error'] as const
const potentialFilters = ['all', ...sourcingPotentialSchema.options] as const
const potentialLabels = { all: 'sourcingAllPotential', ...sourcingPotentialLabels } as const
const candidateLabels = {
  all: 'sourcingAll', passed: 'sourcingPassed', 'low-clarity': 'sourcingLowClarity', blocked: 'sourcingBlocked', 'style-rejected': 'sourcingRejected',
  'needs-review': 'sourcingNeedsReview', pending: 'sourcingPending', error: 'sourcingError',
} as const
const candidateTones = {
  passed: 'success', 'low-clarity': 'warning', blocked: 'danger', 'style-rejected': 'neutral', 'needs-review': 'warning', pending: 'info', error: 'danger',
} as const satisfies Record<SourcingStatus, import('@deepseek-ai/dsh-client-ui-primitives/client').TagTone>
const clarityIssueLabels = {
  'low-resolution': 'sourcingClarityIssueLowResolution',
  'out-of-focus': 'sourcingClarityIssueOutOfFocus',
  'motion-blur': 'sourcingClarityIssueMotionBlur',
  'haze-glare': 'sourcingClarityIssueHazeGlare',
  'heavy-noise': 'sourcingClarityIssueHeavyNoise',
  compression: 'sourcingClarityIssueCompression',
  'soft-detail': 'sourcingClarityIssueSoftDetail',
} as const
const clarityCropLabels = {
  'primary-focus': 'sourcingClarityCropPrimary',
  'secondary-detail': 'sourcingClarityCropSecondary',
} as const
const runLabels = { running: 'sourcingRunRunning', complete: 'sourcingRunComplete', stopped: 'sourcingRunStopped', error: 'sourcingRunError' } as const
const runDotStates = { running: 'ongoing', complete: 'done', stopped: 'idle', error: 'error' } as const
const activityLabels = { searching: 'sourcingActivitySearching', waiting: 'sourcingActivityWaiting', reasoning: 'sourcingActivityReasoning', responding: 'sourcingActivityResponding', saving: 'sourcingActivitySaving', operating: 'sourcingActivityOperation', complete: 'sourcingRunComplete', stopped: 'sourcingRunStopped', error: 'sourcingRunError' } as const
const orientationLabels = { portrait: 'sourcingOrientationPortrait', any: 'sourcingOrientationAny', landscape: 'sourcingOrientationLandscape', squarish: 'sourcingOrientationSquarish' } as const
const modeLabels = { 'unsplash-api': 'sourcingUnsplash', local: 'sourcingLocal' } as const
const searchModeLabels = { hybrid: 'sourcingSearchHybrid', keyword: 'sourcingSearchKeyword', visual: 'sourcingSearchVisual' } as const
const retrievalLabels = { keyword: 'sourcingRetrievalKeyword', visual: 'sourcingRetrievalVisual', both: 'sourcingRetrievalBoth', related: 'sourcingRetrievalRelated' } as const
const retrievalNoticeLabels = { 'no-positive-samples': 'sourcingNoPositiveSamplesFallback', 'visual-fallback-keyword': 'sourcingVisualFallbackKeyword' } as const
const visualFallbackIssueLabels = {
  'source-request-timeout': 'sourcingVisualFallbackTimeout',
  'source-rate-limited': 'sourcingVisualFallbackRateLimited',
  'source-network-failed': 'sourcingVisualFallbackNetwork',
  'source-dns-failed': 'sourcingVisualFallbackNetwork',
  'source-tls-failed': 'sourcingVisualFallbackNetwork',
  'source-response-incomplete': 'sourcingVisualFallbackNetwork',
  'source-protocol-error': 'sourcingVisualFallbackProtocol',
  'source-continuation-invalid': 'sourcingVisualFallbackProtocol',
  'source-client-unavailable': 'sourcingVisualFallbackUnsupported',
  'capability-unavailable': 'sourcingVisualFallbackUnsupported',
} as const
function retrievalNoticeText(t: WorkbenchText, notice: NonNullable<SourcingRun['retrievalNotice']>, issue?: string): string {
  if (notice === 'visual-fallback-keyword' && issue && issue in visualFallbackIssueLabels) {
    return t(visualFallbackIssueLabels[issue as keyof typeof visualFallbackIssueLabels])
  }
  return t(retrievalNoticeLabels[notice])
}
const sampleGradeOrder = { S: 0, A: 1, ungraded: 2 } as const
const decisionLabels = { pass: 'sourcingPass', fail: 'sourcingFail', unclear: 'sourcingUnclear' } as const
const decisionTones = { pass: 'success', fail: 'danger', unclear: 'warning' } as const
const cropStageLabels = {
  promoting: 'sourcingCropStagePromoting', 'original-reviewing': 'sourcingCropStageReviewing',
  'queued-crop': 'sourcingCropStageQueued', 'promotion-failed': 'sourcingCropStageFailed',
} as const
const cropStageTones = { promoting: 'info', 'original-reviewing': 'info', 'queued-crop': 'success', 'promotion-failed': 'danger' } as const
const cropIssueLabels = {
  'crop-batch-cancelled': 'sourcingCropIssueCropBatchCancelled', 'crop-batch-unavailable': 'sourcingCropIssueCropBatchUnavailable',
  'vision-image-too-large': 'sourcingCropIssueImageTooLarge', IMAGE_TOO_LARGE: 'sourcingCropIssueAttachmentTooLarge', IMAGES_TOO_LARGE: 'sourcingCropIssueAttachmentTooLarge',
  'vision-output-truncated': 'sourcingCropIssueVisionTruncated', 'vision-invalid-output': 'sourcingCropIssueVisionInvalid',
  'budget-exhausted': 'sourcingCropIssueBudgetExhausted', 'storage-limit-exceeded': 'sourcingCropIssueStorageFull', 'remote-request-failed': 'sourcingCropIssueRemoteFailed',
  'remote-timeout': 'sourcingCropIssueRemoteFailed', 'remote-idle-timeout': 'sourcingCropIssueRemoteFailed', 'source-protocol-error': 'sourcingCropIssueRemoteFailed',
  cancelled: 'sourcingCropIssueCancelled', 'review-interrupted': 'sourcingCropIssueInterrupted',
} as const

type CandidateId = SourcingCandidate['id']
type Filter = typeof filters[number]
type TextKey = Parameters<WorkbenchText>[0]
type RetryKey = { args: string; operationId: string }
type RelatedState = { starting: boolean; running: boolean; error: TextKey | undefined }
type RelatedRequest = { retry: RetryKey; controller: AbortController | null }
function relatedKey(runId: SourcingRun['id'], candidateId: CandidateId) { return JSON.stringify([runId, candidateId]) }
type Confirmation = { kind: 'delete'; run: SourcingRun; preserveHistory?: boolean } | { kind: 'batch-delete'; runs: SourcingRun[]; preserveHistory?: boolean } | { kind: 'handoff'; run: SourcingRun; candidateIds: CandidateId[]; name: string } | { kind: 'reset-history'; skill: SourcingSkill }

function withValue(t: WorkbenchText, key: TextKey, value: string | number, token: 'name' | 'count') {
  return t(key).replace(`{${token}}`, () => String(value))
}

function taskActivity(run: SourcingRun, t: WorkbenchText) {
  const activity = run.activity
  if (activity?.operation && activity.contentKind === 'operation') {
    const status = { running: 'sourcingExecutionRunning', complete: 'sourcingExecutionComplete', error: 'sourcingExecutionError', cancelled: 'sourcingExecutionCancelled' } as const
    return { prefix: t('sourcingActivityLiveOperation'), text: `${t(sourcingExecutionOperationLabels[activity.operation])} · ${t(status[activity.operationStatus ?? 'running'])}` }
  }
  if (activity?.text) {
    const kind = activity.contentKind ?? (activity.phase === 'reasoning' ? 'reasoning' : activity.phase === 'responding' ? 'response' : undefined)
    const label = run.status !== 'running' ? 'sourcingActivitySaved' : kind === 'reasoning' ? 'sourcingActivityLiveReasoning' : kind === 'response' ? 'sourcingActivityLiveResponse' : 'sourcingActivityLive'
    return { prefix: t(label), text: activity.text }
  }
  return { prefix: '', text: t(run.status === 'running' ? activityLabels[activity?.phase ?? 'waiting'] : 'sourcingActivityUnavailable') }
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
  return candidate.status === 'needs-review' && review?.style.decision === 'unclear' && sourcingRuleIds.every(rule => (review.policy[rule]?.decision ?? 'pass') === 'pass')
}

function canAcceptClarity(candidate: SourcingCandidate) {
  const review = candidate.review
  return candidate.status === 'low-clarity'
    && review !== undefined
    && review.adaptation?.potential !== 'unsuitable'
    && (review.style.decision === 'pass' || (review.style.decision === 'unclear' && candidate.styleAccepted === true))
    && sourcingRuleIds.every(rule => (review.policy[rule]?.decision ?? 'pass') === 'pass')
}

/** @param React Shared React runtime. @param ui Shared controls. @param loadPreview Profile-owned preview leases. @returns Sourcing pages. */
export function createSourcingWorkbench(React: typeof import('react'), ui: typeof import('@deepseek-ai/dsh-client-ui-primitives/client'), loadPreview: typeof sharedPreviewLoader.load = sharedPreviewLoader.load) {
  const usePageVisible = createPageVisibilityHook(React)
  const { Button, Checkbox, Input, Modal, SegmentedTabs, StateDot, Tag } = ui
  const SelectField = createSelectField(React, ui)
  const PotentialTag = createSourcingPotentialTag(React, ui)
  const SourcingSkills = createSourcingSkills(React, ui)
  const SourcingExecutionModal = createSourcingExecution(React, ui, loadPreview)
  const SourcingHistoryModal = createSourcingHistory(React, ui, loadPreview)
  const ImageViewer = createWallpaperImageViewer(React, ui)
  const resolveImageHref = (path: string | undefined) => path && safeResourcePath(path) ? new URL(path.slice(1), document.baseURI).href : undefined
  const saveImage = (href: string) => {
    const link = document.createElement('a')
    link.href = href; link.download = ''; document.body.append(link); link.click(); link.remove()
  }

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

  function RunActionsMenu({ run, passedCount, selectedCount, working, t, onSelect }: { run: SourcingRun; passedCount: number; selectedCount: number; working: boolean; t: WorkbenchText; onSelect(action: string): void }) {
    const [open, setOpen] = React.useState(false)
    const items: import('@deepseek-ai/dsh-client-ui-primitives').MenuEntry[] = [
      { id: 'select-passed', label: t('sourcingSelectPassed'), icon: <ui.IconChecklistOutlineRegular size={14} />, disabled: working || !passedCount || selectedCount === passedCount },
      ...(selectedCount > 0 ? [{ id: 'clear-selection', label: t('sourcingClearSelection'), disabled: working }] : []),
      ...(run.hasMore && run.status === 'complete' ? [{ id: 'more', label: t('sourcingMore'), icon: <ui.IconPlusOutlineRegular size={14} />, disabled: working }] : []),
    ]
    if (run.status !== 'running') items.push({ type: 'separator', id: 'run-sep' }, { id: 'delete', label: t('sourcingDeleteRun'), icon: <ui.IconTrashOutlineRegular size={14} />, danger: true, disabled: working })
    return <ui.Menu portal align="end" compact autoFocus open={open} onClose={() => setOpen(false)} items={items} onSelect={action => { setOpen(false); onSelect(action) }} anchor={<Button type="button" size="sm" variant="ghost" className="vc-sourcing-run-menu-btn" disabled={working} aria-label={t('sourcingRunActions')} title={t('sourcingRunActions')} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(current => !current)}><ui.IconEllipsisOutlineRegular size={14} /></Button>} />
  }

  function CandidateImage({ src, active, t, pending, alt = '' }: { src?: string | undefined; active: boolean; t: WorkbenchText; pending?: boolean; alt?: string }) {
    const frame = React.useRef<HTMLDivElement>(null)
    const [visible, setVisible] = React.useState(false)
    const [loaded, setLoaded] = React.useState<{ src: string; lease: PreviewLease }>()
    const [failed, setFailed] = React.useState<string>()
    React.useEffect(() => {
      if (src && frame.current) return sharedPreviewVisibility.observe(frame.current, setVisible)
    }, [src])
    React.useEffect(() => {
      setLoaded(undefined)
      if (!src || !active || !visible) return
      const controller = new AbortController()
      let lease: PreviewLease | undefined
      void loadPreview(src, controller.signal).then(value => {
        if (controller.signal.aborted) { value.release(); return }
        lease = value; setFailed(undefined); setLoaded({ src, lease: value })
      }, error => { if (!controller.signal.aborted) setFailed(src) })
      return () => { controller.abort(); lease?.release() }
    }, [src, active, visible])
    const preview = active && visible && loaded && loaded.src === src ? loaded.lease.url : undefined
    const isLoading = Boolean(src ? failed !== src : pending)
    return <div ref={frame} className="vc-sourcing-image">
      {preview && failed !== src ? <img src={preview} alt={alt} decoding="async" referrerPolicy="no-referrer" onError={() => setFailed(src)} />
        : isLoading ? <div className="vc-sourcing-image-empty vc-sourcing-image-skeleton" role="status" aria-label={t('sourcingPending')}>
            <span className="vc-skeleton-fill vc-sourcing-image-sheen" aria-hidden="true" />
            <StateDot state="ongoing" size={16} />
          </div>
        : <div className="vc-sourcing-image-empty"><small>{t('sourcingImageUnavailable')}</small></div>}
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

  function RelatedAction({ candidate, state, t, onRelated }: { candidate: SourcingCandidate; state: RelatedState; t: WorkbenchText; onRelated(candidate: SourcingCandidate): void }) {
    const explanationId = React.useId()
    const unavailable = !candidate.canStartRelated
    const reason = unavailable ? 'sourcingRelatedUnavailable' : state.running ? 'sourcingRelatedRunning' : state.starting ? 'sourcingRelatedStarting' : undefined
    return <div className="vc-sourcing-related-action">
      <Button size="sm" variant="ghost" disabled={unavailable || state.starting || state.running} aria-busy={state.starting} aria-describedby={reason ? explanationId : undefined} onClick={() => onRelated(candidate)}>{state.starting && <StateDot state="ongoing" />}{t('sourcingFindSimilar')}</Button>
      {reason && <small id={explanationId}>{t(reason)}</small>}
      {state.error && <p className="vc-notice" role="alert">{t(state.error)}</p>}
    </div>
  }

  function CandidateActionsMenu({ candidate, running, autoCrop, disabled, t, onInspect, onAccept, onAcceptClarity }: { candidate: SourcingCandidate; running: boolean; autoCrop: boolean; disabled: boolean; t: WorkbenchText; onInspect(): void; onAccept(candidate: SourcingCandidate): void; onAcceptClarity(candidate: SourcingCandidate): void }) {
    const [open, setOpen] = React.useState(false)
    return <ui.Menu portal align="end" compact autoFocus open={open} onClose={() => setOpen(false)} items={[
      { id: 'inspect', label: t('sourcingDetails') },
      ...(canAcceptStyle(candidate) ? [{ id: 'accept', label: t('sourcingAcceptStyle'), disabled }] : []),
      ...(canAcceptClarity(candidate) ? [{ id: 'accept-clarity', label: t(autoCrop ? 'sourcingAcceptClarity' : 'sourcingAcceptClarityPassed'), disabled }] : []),
    ]} onSelect={action => { setOpen(false); if (action === 'inspect') onInspect(); if (action === 'accept') onAccept(candidate); if (action === 'accept-clarity') onAcceptClarity(candidate) }} anchor={<Button type="button" size="sm" variant="ghost" className="vc-sourcing-candidate-menu" aria-label={withValue(t, 'sourcingCandidateActions', candidate.name, 'name')} title={withValue(t, 'sourcingCandidateActions', candidate.name, 'name')} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(current => !current)}><ui.IconEllipsisOutlineRegular size={14} /></Button>} />
  }

  function CandidateCard({ candidate, active, hidden, inspected, selected, disabled, running, autoCrop, related, t, inspectorId, selectionMode, canSelectAny, onContextSelect, onInspect, onSelect, onRelated, onAccept, onAcceptClarity }: {
    active: boolean; hidden: boolean; selectionMode: boolean; canSelectAny: boolean; onContextSelect(): void
    candidate: SourcingCandidate; inspected: boolean; selected: boolean; disabled: boolean; running: boolean; autoCrop: boolean; related: RelatedState; t: WorkbenchText; inspectorId: string
    onInspect(): void; onSelect(checked: boolean): void; onRelated(candidate: SourcingCandidate): void; onAccept(candidate: SourcingCandidate): void; onAcceptClarity(candidate: SourcingCandidate): void
  }) {
    const clarityIssueKey = candidate.status === 'low-clarity' && candidate.review?.clarity?.issue ? clarityIssueLabels[candidate.review.clarity.issue] : undefined
    return <li className="vc-sourcing-candidate" data-candidate-id={candidate.id} hidden={hidden} data-inspected={inspected || undefined} data-selected={selected || undefined} onContextMenu={event => {
      if (disabled || (candidate.status !== 'passed' && (!canSelectAny || selectionMode))) return
      event.preventDefault(); onContextSelect()
    }}>
      <div className="vc-sourcing-card-flight"><div className="vc-sourcing-card-front">
      {candidate.status === 'passed' && selectionMode && <button type="button" className="vc-sourcing-candidate-select-btn" aria-pressed={selected} aria-label={withValue(t, 'sourcingSelect', candidate.name, 'name')} title={withValue(t, 'sourcingSelect', candidate.name, 'name')} disabled={disabled} data-selected={selected || undefined} onClick={() => onSelect(!selected)}><ui.IconCheckOutlineRegular size={16} aria-hidden="true" /></button>}
      <button type="button" className="vc-sourcing-candidate-open" aria-label={withValue(t, 'sourcingInspect', candidate.name, 'name')} aria-controls={inspectorId} aria-pressed={inspected} onClick={onInspect}>
        <CandidateImage src={candidate.preview} active={active && !hidden} t={t} pending={candidate.status === 'pending'} />
        <span className="vc-sourcing-candidate-name" title={candidate.name}>{candidate.name}</span>
      </button>
      <div className="vc-sourcing-candidate-meta">
        <Tag tone={candidateTones[candidate.status]}>{t(candidateLabels[candidate.status])}</Tag>
        {clarityIssueKey && <Tag tone="neutral">{t(clarityIssueKey)}</Tag>}
        {candidate.cropStage && <Tag tone={cropStageTones[candidate.cropStage]}>{t(cropStageLabels[candidate.cropStage])}</Tag>}
        {candidate.review?.adaptation && !clarityIssueKey && <PotentialTag potential={candidate.review.adaptation.potential} t={t} />}
        {candidate.retrievalSource && <span className="vc-sourcing-source-note">{t(retrievalLabels[candidate.retrievalSource])}</span>}
      </div>
      <footer className="vc-sourcing-candidate-footer">
        <RelatedAction candidate={candidate} state={related} t={t} onRelated={onRelated} />
        <CandidateActionsMenu candidate={candidate} running={running} autoCrop={autoCrop} disabled={disabled} t={t} onInspect={onInspect} onAccept={onAccept} onAcceptClarity={onAcceptClarity} />
      </footer>
      </div><div className="vc-sourcing-card-back" aria-hidden="true" /><div className="vc-sourcing-card-sheen" aria-hidden="true" /></div>
    </li>
  }

  function Inspector({ active, open, width, maxWidth, dragging, onWidthChange, onDraggingChange, candidate, runs, runsError, loading, selectedRunId, runningCount, autoCrop, t, pending, running, related, id, heading, onClose, onBackToSessions, onSelectRun, onExecution, onStopRun, onDeleteRun, onBatchDeleteRuns, onRetryRuns, onAccept, onAcceptClarity, onRelated }: {
    active: boolean; width: number; maxWidth: number; dragging: boolean; onWidthChange(width: number): void; onDraggingChange(dragging: boolean): void
    open: boolean; candidate: SourcingCandidate | undefined; runs: readonly SourcingRun[]; runsError: boolean; loading: boolean
    selectedRunId: SourcingRun['id'] | undefined; runningCount: number; autoCrop: boolean; t: WorkbenchText; pending: string | undefined; running: boolean; related: RelatedState; id: string
    heading: import('react').RefCallback<HTMLElement>; onClose(): void; onBackToSessions(): void; onSelectRun(run: SourcingRun): void; onExecution(run: SourcingRun): void
    onStopRun(run: SourcingRun): void; onDeleteRun(run: SourcingRun): void; onBatchDeleteRuns(runs: SourcingRun[]): void; onRetryRuns(): void
    onAccept(candidate: SourcingCandidate): void; onAcceptClarity(candidate: SourcingCandidate): void; onRelated(candidate: SourcingCandidate): void
  }) {
    const asideRef = React.useRef<HTMLElement>(null)
    const dragCleanup = React.useRef<(() => void) | null>(null)
    const [batchDeleteMode, setBatchDeleteMode] = React.useState(false)
    const [selectedRunIds, setSelectedRunIds] = React.useState<Set<SourcingRun['id']>>(() => new Set())
    const [viewerIndex, setViewerIndex] = React.useState<number | null>(null)
    const deletableRuns = runs.filter(item => item.status !== 'running')
    const selectedDeletable = deletableRuns.filter(item => selectedRunIds.has(item.id))
    const allDeletableSelected = deletableRuns.length > 0 && selectedDeletable.length === deletableRuns.length
    const primaryImage = candidate ? candidate.reviewImage ?? candidate.preview : undefined
    const viewerSlides = React.useMemo(() => {
      if (!candidate) return []
      const slides: { src: string; label: string; dimensions?: { width: number; height: number } }[] = []
      if (primaryImage) slides.push({ src: primaryImage, label: candidate.name })
      for (const crop of candidate.clarityCrops ?? []) {
        slides.push({ src: crop.image, label: `${candidate.name} · ${t(clarityCropLabels[crop.label])}`, dimensions: { width: crop.width, height: crop.height } })
      }
      return slides
    }, [candidate, primaryImage, t])
    const activeViewerSlide = viewerIndex !== null ? viewerSlides[viewerIndex] : undefined
    const activeViewerHref = resolveImageHref(activeViewerSlide?.src)
    React.useLayoutEffect(() => { if (asideRef.current) asideRef.current.inert = !open }, [open])
    React.useEffect(() => () => dragCleanup.current?.(), [])
    React.useEffect(() => { setViewerIndex(null) }, [candidate?.id, open])
    React.useEffect(() => {
      if (candidate || deletableRuns.length === 0) {
        setBatchDeleteMode(false)
        setSelectedRunIds(new Set())
      } else {
        setSelectedRunIds(current => {
          const valid = new Set(deletableRuns.map(item => item.id))
          let changed = false
          for (const itemId of current) if (!valid.has(itemId)) { changed = true; break }
          return changed ? new Set([...current].filter(itemId => valid.has(itemId))) : current
        })
      }
    }, [candidate, runs])
    function toggleRunSelection(targetId: SourcingRun['id'], checked: boolean) {
      setSelectedRunIds(current => {
        const next = new Set(current)
        if (checked) next.add(targetId)
        else next.delete(targetId)
        return next
      })
    }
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
    return <aside ref={asideRef} id={id} className="vc-sourcing-inspector" data-open={open} aria-hidden={!open} aria-label={candidate ? t('sourcingInspector') : undefined} aria-labelledby={candidate ? undefined : `${id}-heading`}>
      <div className="vc-sourcing-inspector-resizer" role="separator" aria-orientation="vertical" aria-label={t('sourcingResizeSidebar')} aria-valuemin={INSPECTOR_MIN} aria-valuemax={maxWidth} aria-valuenow={width} tabIndex={open ? 0 : -1} data-dragging={dragging || undefined} onPointerDown={startResize} onKeyDown={event => {
        if (!['ArrowLeft', 'ArrowRight', 'Home'].includes(event.key)) return
        event.preventDefault(); writeInspectorWidth(resize(event.key === 'Home' ? INSPECTOR_DEFAULT : width + (event.key === 'ArrowLeft' ? 16 : -16)))
      }} />
      <div className="vc-sourcing-inspector-inner">
      <div className="vc-sourcing-inspector-head">
        {candidate ? <Button ref={heading} size="sm" variant="ghost" onClick={onBackToSessions}><ui.IconChevronLeftOutlineRegular size={14} />{t('sourcingBackToSessions')}</Button> : <React.Fragment>
          <h3 ref={heading} id={`${id}-heading`} tabIndex={-1}>{t('sourcingSessions')}</h3>
          {runningCount > 0 && <span className="vc-sourcing-running-count" role="status">{withValue(t, 'sourcingRunningCount', runningCount, 'count')}</span>}
          {deletableRuns.length > 0 && <Button size="sm" variant="ghost" disabled={pending !== undefined} onClick={() => {
            setBatchDeleteMode(current => {
              if (current) setSelectedRunIds(new Set())
              return !current
            })
          }}>{t(batchDeleteMode ? 'sourcingBatchDeleteCancel' : 'sourcingBatchDelete')}</Button>}
          <Button size="sm" variant="ghost" className="vc-sourcing-inspector-close" aria-label={t('sourcingHideSidebar')} title={t('sourcingHideSidebar')} onClick={onClose}><ui.IconCloseOutlineRegular size={16} /></Button>
        </React.Fragment>}
      </div>
      <div className="vc-sourcing-inspector-body">
        {candidate ? <React.Fragment>
          <div className="vc-sourcing-inspector-stage">
            <button type="button" className="vc-sourcing-inspector-stage-btn" disabled={!primaryImage} aria-label={t('sourcingPreviewFullImage')} title={t('sourcingPreviewFullImage')} onClick={() => { if (primaryImage) setViewerIndex(0) }}>
              <CandidateImage key={candidate.id} active={active && open} src={primaryImage} t={t} pending={candidate.status === 'pending'} alt={candidate.name} />
            </button>
          </div>
          <div className="vc-sourcing-row vc-sourcing-inspector-summary"><h4>{candidate.name}</h4><Tag tone={candidateTones[candidate.status]}>{t(candidateLabels[candidate.status])}</Tag>{candidate.cropStage && <Tag tone={cropStageTones[candidate.cropStage]}>{t(cropStageLabels[candidate.cropStage])}</Tag>}</div>
          {candidate.cropIssue && <p className="vc-notice" role="status">{t(cropIssueLabels[candidate.cropIssue as keyof typeof cropIssueLabels] ?? 'sourcingCropStageFailed')}</p>}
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
            {candidate.review.clarity && <div>
              <dt>
                <span>{t('sourcingClarityEvidence')}</span>
                <span className="vc-sourcing-row">
                  {candidate.review.clarity.issue && <Tag tone="neutral">{t(clarityIssueLabels[candidate.review.clarity.issue])}</Tag>}
                  <Tag tone={decisionTones[candidate.review.clarity.decision]}>{t(decisionLabels[candidate.review.clarity.decision])}</Tag>
                </span>
              </dt>
              <dd>{candidate.review.clarity.evidence}</dd>
            </div>}
            <div><dt><span>{t('sourcingStyleEvidence')}</span><Tag tone={decisionTones[candidate.review.style.decision]}>{t(decisionLabels[candidate.review.style.decision])}</Tag></dt><dd>{candidate.review.style.evidence}</dd></div>
          </dl> : <p className="vc-sourcing-muted">{t('sourcingNoEvidence')}</p>}
          {candidate.clarityCrops && candidate.clarityCrops.length > 0 && <div className="vc-sourcing-clarity-crops">
            <h5>{t('sourcingClarityCropsHeading')}</h5>
            <div className="vc-sourcing-clarity-crop-grid">
              {candidate.clarityCrops.map((crop, index) => <figure key={`${candidate.id}-clarity-${index}`} className="vc-sourcing-clarity-crop">
                <button type="button" className="vc-sourcing-clarity-crop-btn" aria-label={withValue(t, 'sourcingInspect', t(clarityCropLabels[crop.label]), 'name')} title={t('sourcingPreviewFullImage')} onClick={() => setViewerIndex((primaryImage ? 1 : 0) + index)}>
                  <CandidateImage active={active && open} src={crop.image} t={t} alt={t(clarityCropLabels[crop.label])} />
                </button>
                <figcaption>{t(clarityCropLabels[crop.label])} · {crop.width}×{crop.height}</figcaption>
              </figure>)}
            </div>
          </div>}
          {candidate.styleAccepted && <p className="vc-sourcing-accepted">{t('sourcingStyleAccepted')}</p>}
          {candidate.clarityAccepted && <p className="vc-sourcing-accepted">{t('sourcingClarityAccepted')}</p>}
          <RelatedAction candidate={candidate} state={related} t={t} onRelated={onRelated} />
          {canAcceptStyle(candidate) && <Button variant="outline" disabled={pending !== undefined} aria-busy={pending === 'accept'} onClick={() => onAccept(candidate)}>{pending === 'accept' && <StateDot state="ongoing" />}{t('sourcingAcceptStyle')}</Button>}
          {canAcceptClarity(candidate) && <Button variant="outline" disabled={pending !== undefined} aria-busy={pending === 'accept-clarity'} onClick={() => onAcceptClarity(candidate)}>{pending === 'accept-clarity' && <StateDot state="ongoing" />}{t(autoCrop ? 'sourcingAcceptClarity' : 'sourcingAcceptClarityPassed')}</Button>}
        </React.Fragment> : <React.Fragment>
          {runsError && <div className="vc-notice vc-sourcing-row" role="alert">{t('sourcingRunLoadError')}<Button size="sm" onClick={onRetryRuns}>{t('retry')}</Button></div>}
          {batchDeleteMode && deletableRuns.length > 0 && <div className="vc-sourcing-session-batch-bar">
            <Button size="sm" variant="ghost" disabled={pending !== undefined} onClick={() => setSelectedRunIds(allDeletableSelected ? new Set() : new Set(deletableRuns.map(item => item.id)))}>
              {t(allDeletableSelected ? 'sourcingBatchDeleteClear' : 'sourcingBatchDeleteSelectAll')}
            </Button>
            <Button size="sm" variant="outline" disabled={pending !== undefined || selectedDeletable.length === 0} onClick={() => onBatchDeleteRuns(selectedDeletable)}>
              {withValue(t, 'sourcingBatchDeleteAction', selectedDeletable.length, 'count')}
            </Button>
          </div>}
          {runs.length > 0 ? <ul className="vc-sourcing-session-list" aria-label={t('sourcingSessions')}>{runs.map(item => {
            const passedCount = item.candidates.filter(candidate => candidate.status === 'passed').length
            const activity = taskActivity(item, t)
            const canDeleteItem = item.status !== 'running'
            const checked = selectedRunIds.has(item.id)
            return <li key={item.id} className="vc-sourcing-session-item" data-active={item.id === selectedRunId || undefined} data-selected={batchDeleteMode && checked || undefined} data-status={item.status}>
              <div className="vc-sourcing-session-row">
                {batchDeleteMode && <span className="vc-sourcing-session-check">
                  <Checkbox checked={checked} disabled={!canDeleteItem || pending !== undefined} onChange={next => toggleRunSelection(item.id, next)} label="" />
                </span>}
                <button type="button" className="vc-sourcing-session-open" aria-pressed={batchDeleteMode ? checked : item.id === selectedRunId} onClick={() => {
                  if (batchDeleteMode) {
                    if (canDeleteItem && pending === undefined) toggleRunSelection(item.id, !checked)
                  } else {
                    onSelectRun(item)
                  }
                }}>
                  <span className="vc-sourcing-session-head"><span role="img" aria-label={t(runLabels[item.status])}><StateDot state={runDotStates[item.status]} /></span><span className="vc-sourcing-session-skill">{item.skill.criteria.name}</span>
                    <span className="vc-sourcing-session-state">{t(runLabels[item.status])}</span><span className="vc-sourcing-session-progress">{item.targetPassedCount === undefined ? withValue(t, 'sourcingSessionPassedCount', passedCount, 'count') : `${passedCount}/${item.targetPassedCount}`}</span>
                  </span>
                  <span className="vc-sourcing-session-query" title={`${item.query} · ${new Date(item.createdAt).toLocaleString()}`}>{item.query}</span>
                  <span className="vc-sourcing-session-activity" title={item.activity?.text || activity.text}>
                    {activity.prefix && <span className="vc-sourcing-session-activity-label">{activity.prefix}</span>}{activity.text}
                  </span>
                </button>
              </div>
              {!batchDeleteMode && <footer className="vc-sourcing-session-footer">
                <Button className="vc-sourcing-session-execution" size="sm" variant="ghost" aria-label={`${t('sourcingExecutionTitle')} · ${item.query}`} onClick={() => onExecution(item)}>{t('sourcingExecutionTitle')}</Button>
                {item.status === 'running' ? <Button className="vc-sourcing-session-action" size="sm" variant="ghost" disabled={pending !== undefined} aria-label={`${t('sourcingStop')} · ${item.query}`} onClick={() => onStopRun(item)}>{t('sourcingStop')}</Button>
                  : <Button className="vc-sourcing-session-action" size="sm" variant="ghost" disabled={pending !== undefined} aria-label={`${t('sourcingDeleteRun')} · ${item.query}`} onClick={() => onDeleteRun(item)}>{t('sourcingDeleteRun')}</Button>}
              </footer>}
            </li>
          })}</ul> : loading ? <ul className="vc-sourcing-session-skeleton-list" role="status" aria-label={t('workbenchLoading')}>
            {['s-1', 's-2', 's-3', 's-4'].map(id => <li key={id} className="vc-sourcing-session-skeleton" aria-hidden="true">
              <div className="vc-sourcing-session-skeleton-head">
                <span className="vc-skeleton-fill vc-sourcing-sk-title" />
                <span className="vc-skeleton-fill vc-sourcing-sk-badge" />
              </div>
              <span className="vc-skeleton-fill vc-sourcing-sk-line" />
              <span className="vc-skeleton-fill vc-sourcing-sk-line-short" />
            </li>)}
          </ul>
            : !runsError && <div className="vc-sourcing-session-empty"><span className="vc-sourcing-empty-icon" aria-hidden="true"><ui.IconFlatListOutlineRegular size={18} /></span><p>{t('sourcingNoRuns')}</p><p className="vc-sourcing-muted">{t('sourcingSessionEmptyHint')}</p></div>}
        </React.Fragment>}
      </div>
      </div>
      {activeViewerSlide && activeViewerHref && <ImageViewer
        src={activeViewerHref}
        label={activeViewerSlide.label}
        dimensions={activeViewerSlide.dimensions}
        navigation={viewerSlides.length > 1 && viewerIndex !== null ? {
          previous: viewerIndex > 0 ? () => setViewerIndex(viewerIndex - 1) : undefined,
          next: viewerIndex < viewerSlides.length - 1 ? () => setViewerIndex(viewerIndex + 1) : undefined,
          label: `${viewerIndex + 1} / ${viewerSlides.length}`,
        } : undefined}
        onClose={() => setViewerIndex(null)}
        onSave={() => saveImage(activeViewerHref)}
        t={t}
      />}
    </aside>
  }

  function SourcingWorkspace({ searchFocus, view, actions, refreshKey, t, onEditSkills, onSearch, onHandoff, onOpenStorageSettings, renderFactorySlot }: {
    searchFocus?: { target: string }; view: 'search' | 'skills' | 'hidden'; actions: WorkbenchActions; refreshKey: number; t: WorkbenchText;
    onEditSkills(): void; onSearch(): void; onHandoff(runId: string): void; onOpenStorageSettings?(): void
  } & Partial<PropsRenderFactories>) {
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
    // Automatic crop admission is the default end-to-end path; the batch is created on the first confirmed original.
    const [autoCrop, setAutoCrop] = React.useState(true)
    const [runStripExpanded, setRunStripExpanded] = React.useState(false)
    const [historyNotice, setHistoryNotice] = React.useState<{ name: string; cleared: number }>()
    const [runId, setRunId] = React.useState<SourcingRun['id']>()
    const [filter, setFilter] = React.useState<Filter>('all')
    const [potentialFilter, setPotentialFilter] = React.useState<typeof potentialFilters[number]>('all')
    const [inspectorOpen, setInspectorOpen] = React.useState(true)
    const [inspectorWidth, setInspectorWidth] = React.useState(readInspectorWidth)
    const [inspectorDragging, setInspectorDragging] = React.useState(false)
    const [selectionMode, setSelectionMode] = React.useState(false)
    const [dismissedStorageRuns, setDismissedStorageRuns] = React.useState<Set<string>>(() => new Set())
    const [dismissedNotices, setDismissedNotices] = React.useState<Set<string>>(() => new Set())
    const dismissNotice = (key: string) => {
      setDismissedNotices(current => {
        if (current.has(key)) return current
        const next = new Set(current)
        next.add(key)
        return next
      })
    }
    const searchPageRef = React.useRef<HTMLDivElement>(null)
    const candidateGrid = React.useRef<HTMLUListElement>(null)
    const cardMotion = React.useRef<SourcingCardMotion | undefined>(undefined)
    const motionGrid = React.useRef<HTMLUListElement | null>(null)
    const pageWidth = searchPageRef.current?.getBoundingClientRect().width ?? 0
    const maxInspectorWidth = pageWidth > 0 ? Math.min(INSPECTOR_MAX, Math.max(280, Math.floor(pageWidth - 360))) : INSPECTOR_MAX
    const [inspectedId, setInspectedId] = React.useState<CandidateId>()
    const [selected, setSelected] = React.useState<ReadonlySet<CandidateId>>(new Set())
    const [confirmation, setConfirmation] = React.useState<Confirmation>()
    const [historyOpen, setHistoryOpen] = React.useState(false)
    const [executionRun, setExecutionRun] = React.useState<SourcingRun>()
    const relatedRequests = React.useRef(new Map<string, RelatedRequest>())
    const [relatedPending, setRelatedPending] = React.useState<ReadonlySet<string>>(new Set())
    const [relatedErrors, setRelatedErrors] = React.useState<ReadonlyMap<string, TextKey>>(new Map())
    const active = React.useRef<AbortController | null>(null)
    const readController = React.useRef<AbortController | null>(null)
    const startRetry = React.useRef<RetryKey | undefined>(undefined)
    const handoffRetry = React.useRef<RetryKey | undefined>(undefined)
    const inspectorToggle = React.useRef<HTMLButtonElement>(null)
    const inspectorHeading = React.useRef<HTMLElement | null>(null)
    const inspectorFocusFrame = React.useRef<number | undefined>(undefined)
    const bindInspectorHeading = React.useCallback((element: HTMLElement | null) => { inspectorHeading.current = element }, [])
    const inspectorId = React.useId()
    const statusTabsId = React.useId()
    const resultsPanelId = `${statusTabsId}-results`
    const pageVisible = usePageVisible()
    const searchActive = view === 'search' && pageVisible, sourcingActive = view !== 'hidden' && pageVisible
    const skill = skillsView?.skills.find(item => item.id === skillId) ?? skillsView?.skills[0]
    const positiveSamples = (skill?.samples.filter(sample => sample.role === 'positive') ?? []).sort((a, b) => sampleGradeOrder[a.grade ?? 'ungraded'] - sampleGradeOrder[b.grade ?? 'ungraded'])
    const selectedSeed = positiveSamples.some(sample => sample.imageId === seedImageId) ? seedImageId : ''
    const missingVisualSample = searchMode === 'visual' && !positiveSamples.length
    const defaultQuery = (skill && skillsView?.nextQueries?.[skill.id]) ?? skill?.criteria.queries[0] ?? ''
    const query = phrase ?? defaultQuery
    const run = runsView?.runs.find(item => item.id === runId) ?? runsView?.runs[0]
    const currentRunId = run?.id
    const runStatus = run?.status
    const inspected = run?.candidates.find(candidate => candidate.id === inspectedId)
    const passed = run?.candidates.filter(candidate => candidate.status === 'passed') ?? []
    const selectedIds = passed.filter(candidate => selected.has(candidate.id)).map(candidate => candidate.id)
    const showSelection = selectionMode || selectedIds.length > 0
    const pollInterval = runsView?.pollIntervalMs
    const runningCount = runsView?.runs.filter(item => item.status === 'running').length ?? 0
    const previousRunningCount = React.useRef(runningCount)
    React.useEffect(() => {
      if (runningCount < previousRunningCount.current) {
        setError(current => current === 'sourcingRunLimit' ? undefined : current)
        setSkillsRefresh(current => current + 1)
      }
      previousRunningCount.current = runningCount
    }, [runningCount])
    // Measure source/target positions before the new grid cells paint.
    React.useLayoutEffect(() => {
      if (motionGrid.current !== candidateGrid.current) { cardMotion.current?.dispose(); cardMotion.current = undefined; motionGrid.current = candidateGrid.current }
      if (candidateGrid.current && !cardMotion.current) cardMotion.current = createSourcingCardMotion(candidateGrid.current)
      cardMotion.current?.update({ runId: currentRunId, context: `${filter}:${potentialFilter}`, active: searchActive && runStatus === 'running' })
    })
    React.useEffect(() => () => { cardMotion.current?.dispose(); cardMotion.current = undefined }, [])

    React.useEffect(() => () => {
      active.current?.abort(); readController.current?.abort()
      for (const request of relatedRequests.current.values()) request.controller?.abort()
      if (inspectorFocusFrame.current !== undefined) window.cancelAnimationFrame(inspectorFocusFrame.current)
    }, [])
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
      setError(undefined)
      readController.current?.abort()
      readController.current = null
      setRunId(id)
      setRunStripExpanded(false)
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

    React.useEffect(() => {
      if (!searchFocus) return
      const id = sourcingRunSchema.shape.id.parse(searchFocus.target)
      selectRun(id)
      void readRun(id)
    }, [searchFocus])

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
        const args = { skillId: skill.id, query: query.trim(), mode: 'unsplash-api', orientation, searchMode, ...(allowDuplicates ? { allowDuplicates: true } : {}), ...(autoCrop ? { autoCrop: true } : {}), ...(targetPassedCount ? { targetPassedCount: Number(targetPassedCount) } : {}), ...(searchMode !== 'keyword' && selectedSeed ? { seedImageId: selectedSeed } : {}) }
        const retry = operationId(startRetry.current, args)
        startRetry.current = retry
        const result = runReadSchema.parse(await invoke('sourcing-run-start', { ...args, operationId: retry.operationId }, signal))
        signal.throwIfAborted()
        updateRun(result.run)
        selectRun(result.run.id)
        if (!allowDuplicates && searchMode !== 'visual' && skill.criteria.queries.some(item => item.trim().toLowerCase() === query.trim().toLowerCase())) {
          setPhrase(undefined)
        }
        startRetry.current = undefined
      })
    }

    async function startLocalRun() {
      if (!runsView || !skill || working) return
      await perform('local', 'sourcingRunStartError', async signal => {
        const files = await pickSourcingFiles(actions, signal, t('sourcingPickImages')).catch(failure => {
          if (!signal.aborted) setError(sourcingFailure(failure, 'sourcingPickError'))
          return []
        })
        if (!files.length) return
        signal.throwIfAborted()
        const args = { skillId: skill.id, query: skill.criteria.name, mode: 'local', ...(autoCrop ? { autoCrop: true } : {}), files }
        const retry = operationId(startRetry.current, args)
        startRetry.current = retry
        const result = runReadSchema.parse(await invoke('sourcing-run-start', { ...args, operationId: retry.operationId }, signal))
        signal.throwIfAborted()
        updateRun(result.run)
        selectRun(result.run.id)
        startRetry.current = undefined
      })
    }

    function relatedState(candidate?: SourcingCandidate): RelatedState {
      if (!run || !candidate) return { starting: false, running: false, error: undefined }
      const key = relatedKey(run.id, candidate.id)
      return {
        starting: relatedPending.has(key),
        running: runsView?.runs.some(item => item.status === 'running' && item.relatedSource?.runId === run.id && item.relatedSource.candidateId === candidate.id) ?? false,
        error: relatedErrors.get(key),
      }
    }

    async function startRelated(candidate: SourcingCandidate) {
      if (!run || !candidate.canStartRelated || relatedState(candidate).running) return
      const sourceRun = run, key = relatedKey(sourceRun.id, candidate.id), previous = relatedRequests.current.get(key)
      if (previous?.controller) return
      const args = { id: sourceRun.id, candidateId: candidate.id }
      const request: RelatedRequest = { retry: operationId(previous?.retry, args), controller: new AbortController() }
      const controller = request.controller
      if (!controller) return
      relatedRequests.current.set(key, request)
      // Pin the source before a child can become the default first task.
      setRunId(current => current ?? sourceRun.id)
      setRelatedPending(current => new Set([...current, key]))
      setRelatedErrors(current => { const next = new Map(current); next.delete(key); return next })
      try {
        const result = runReadSchema.parse(await invoke('sourcing-related-start', { ...args, operationId: request.retry.operationId }, controller.signal))
        if (controller.signal.aborted || relatedRequests.current.get(key) !== request) return
        updateRun(result.run)
        relatedRequests.current.delete(key)
      } catch (failure) {
        if (!controller.signal.aborted && relatedRequests.current.get(key) === request) {
          const code = z.object({ code: z.string() }).passthrough().safeParse(failure).data?.code
          const message = code === 'SOURCING_RUN_LIMIT' ? 'sourcingRelatedLimit' : sourcingFailure(failure, 'sourcingRelatedStartError')
          setRelatedErrors(current => new Map([...current, [key, message]]))
        }
      } finally {
        if (relatedRequests.current.get(key) === request) request.controller = null
        if (!controller.signal.aborted) setRelatedPending(current => { const next = new Set(current); next.delete(key); return next })
      }
    }

    async function runAction(operation: 'more' | 'stop' | 'accept' | 'accept-clarity', candidate?: SourcingCandidate, targetRun = run) {
      if (!targetRun || (operation === 'accept' && targetRun.status === 'running')) return
      const isDecision = operation === 'accept' || operation === 'accept-clarity'
      const args = {
        id: targetRun.id,
        ...(candidate ? { candidateId: candidate.id } : {}),
        ...(operation === 'accept-clarity' ? { decision: 'accept-clarity' } : {}),
      }
      const route = isDecision ? 'sourcing-candidate-decide' : `sourcing-run-${operation}`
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
          if (target.id === skill?.id) setPhrase(undefined)
          setSkillsRefresh(current => current + 1)
          setConfirmation(undefined)
        })
        return
      }
      if (confirmation.kind === 'batch-delete') {
        const targets = confirmation.runs
        const preserveHistory = confirmation.preserveHistory ?? true
        await perform('confirm', 'sourcingRunActionError', async signal => {
          const deletedIds = new Set<string>()
          for (const target of targets) {
            await invoke('sourcing-run-delete', { id: target.id, preserveHistory }, signal)
            signal.throwIfAborted()
            deletedIds.add(target.id)
          }
          setRunsView(current => current && { ...current, runs: current.runs.filter(item => !deletedIds.has(item.id)) })
          if (currentRunId && deletedIds.has(currentRunId)) selectRun()
          setConfirmation(undefined)
        })
        return
      }
      const { run: target } = confirmation
      await perform('confirm', confirmation.kind === 'delete' ? 'sourcingRunActionError' : 'sourcingHandoffError', async signal => {
        if (confirmation.kind === 'delete') {
          await invoke('sourcing-run-delete', { id: target.id, preserveHistory: confirmation.preserveHistory ?? true }, signal)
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

    function cancelInspectorFocus() {
      if (inspectorFocusFrame.current === undefined) return
      window.cancelAnimationFrame(inspectorFocusFrame.current)
      inspectorFocusFrame.current = undefined
    }

    function focusInspectorHeading() {
      cancelInspectorFocus()
      inspectorFocusFrame.current = window.requestAnimationFrame(() => {
        inspectorFocusFrame.current = undefined
        inspectorHeading.current?.focus()
      })
    }

    function openInspector(candidate?: SourcingCandidate) {
      setInspectedId(candidate?.id)
      setInspectorOpen(true)
      focusInspectorHeading()
    }

    function backToSessions() {
      setInspectedId(undefined)
      focusInspectorHeading()
    }

    function closeInspector() {
      cancelInspectorFocus()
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

    const candidates = [...(run?.candidates ?? [])].reverse()
    const forStatus = candidates.filter(candidate => filter === 'all' || candidate.status === filter)
    const forPotential = candidates.filter(candidate => potentialFilter === 'all' || candidate.review?.adaptation?.potential === potentialFilter)
    const visibleCandidates = forPotential.filter(candidate => filter === 'all' || candidate.status === filter)
    const visibleIds = new Set(visibleCandidates.map(candidate => candidate.id))
    const statusItem = (key: Filter) => ({ value: key, id: `${statusTabsId}-${key}`, panelId: resultsPanelId, label: <React.Fragment>{t(candidateLabels[key])} <span className="vc-sourcing-count">{key === 'all' ? forPotential.length : forPotential.filter(candidate => candidate.status === key).length}</span></React.Fragment> })
    const statusItems: [ReturnType<typeof statusItem>, ...ReturnType<typeof statusItem>[]] = [statusItem('all'), ...filters.filter((key): key is Exclude<Filter, 'all'> => key !== 'all' && (key === 'pending' ? runStatus === 'running' || filter === key || candidates.some(candidate => candidate.status === key) : key === 'error' ? filter === key || candidates.some(candidate => candidate.status === key) : true)).map(statusItem)]
    const closeConfirmation = () => { if (!working) { setConfirmation(undefined); setError(undefined) } }
    type FloatingNotice = {
      key: string
      tone: 'warn' | 'danger' | 'info'
      role: 'status' | 'alert'
      text: string
      action?: import('react').ReactNode
      onDismiss: () => void
    }
    const floatingNotices: FloatingNotice[] = []
    if (run?.retrievalNotice) {
      const key = `retrieval:${run.id}:${run.retrievalNotice}:${run.retrievalIssue ?? ''}`
      if (!dismissedNotices.has(key)) {
        floatingNotices.push({
          key,
          tone: 'warn',
          role: 'status',
          text: retrievalNoticeText(t, run.retrievalNotice, run.retrievalIssue),
          onDismiss: () => dismissNotice(key),
        })
      }
    }
    if (run && (run.issue === 'storage-limit-exceeded' || run.autoCropIssue === 'storage-limit-exceeded')) {
      const key = `storage:${run.id}`
      if (!dismissedNotices.has(key)) {
        floatingNotices.push({
          key,
          tone: 'danger',
          role: 'alert',
          text: t('sourcingStorageLimitBody'),
          ...(onOpenStorageSettings ? { action: <Button size="sm" variant="primary" onClick={() => onOpenStorageSettings()}>{t('sourcingGoToStorageSettings')}</Button> } : {}),
          onDismiss: () => dismissNotice(key),
        })
      }
    } else if (run?.issue) {
      const key = `issue:${run.id}:${run.issue}`
      if (!dismissedNotices.has(key)) {
        floatingNotices.push({
          key,
          tone: 'warn',
          role: 'status',
          text: t('sourcingRunIssue'),
          onDismiss: () => dismissNotice(key),
        })
      }
    }
    if (run && pollError) {
      const key = `poll:${run.id}`
      if (!dismissedNotices.has(key)) {
        floatingNotices.push({
          key,
          tone: 'danger',
          role: 'alert',
          text: t('sourcingRunReadError'),
          action: <Button size="sm" disabled={working} onClick={() => { if (runningCount) setPollRefresh(value => value + 1); void readRun(run.id) }}>{t('retry')}</Button>,
          onDismiss: () => dismissNotice(key),
        })
      }
    }
    if (skillsError) {
      const key = 'skills-error'
      if (!dismissedNotices.has(key)) {
        floatingNotices.push({
          key,
          tone: 'danger',
          role: 'alert',
          text: t('sourcingSkillReadError'),
          action: <Button size="sm" onClick={() => setSkillsRefresh(value => value + 1)}>{t('retry')}</Button>,
          onDismiss: () => dismissNotice(key),
        })
      }
    }
    if (runsError) {
      const key = 'runs-error'
      if (!dismissedNotices.has(key)) {
        floatingNotices.push({
          key,
          tone: 'danger',
          role: 'alert',
          text: t('sourcingRunLoadError'),
          action: <Button size="sm" onClick={() => setRunsRefresh(value => value + 1)}>{t('retry')}</Button>,
          onDismiss: () => dismissNotice(key),
        })
      }
    }
    if (historyNotice) {
      floatingNotices.push({
        key: `history:${historyNotice.name}:${historyNotice.cleared}`,
        tone: 'info',
        role: 'status',
        text: t(historyNotice.cleared ? 'sourcingResetHistoryDone' : 'sourcingResetHistoryEmpty').replace('{count}', String(historyNotice.cleared)).replace('{name}', () => historyNotice.name),
        onDismiss: () => setHistoryNotice(undefined),
      })
    }
    if (error && !confirmation) {
      floatingNotices.push({
        key: `error:${error}`,
        tone: 'danger',
        role: 'alert',
        text: t(error),
        onDismiss: () => setError(undefined),
      })
    }

    return <React.Fragment>
      <div ref={searchPageRef} className="vc-sourcing-search-page" data-inspector-open={inspectorOpen} data-dragging={inspectorDragging || undefined} style={{ '--vc-sourcing-inspector': `${inspectorWidth}px` } as import('react').CSSProperties} hidden={view !== 'search'}>
        <div className="vc-sourcing-page vc-sourcing-search">
          <header className="vc-sourcing-topbar">
            <div className="vc-sourcing-heading"><h2>{t('sourcingSearch')}</h2></div>
            <div className="vc-sourcing-topbar-actions">
              <Button type="button" size="sm" variant="ghost" disabled={working || !runsView || !skill} aria-busy={pending === 'local'} onClick={() => { void startLocalRun() }}><ui.IconFolderOpenOutlineRegular size={14} />{t('sourcingLocal')}</Button>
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
                 <Checkbox checked={autoCrop} disabled={working} onChange={setAutoCrop} label={t('sourcingAutoCrop')} />
                 <Button type="button" size="sm" variant="ghost" disabled={working} onClick={() => setHistoryOpen(true)}>{t('sourcingHistory')}</Button>
                  <Button type="button" size="sm" variant="outline" disabled={working || !skill} title={t('sourcingResetHistory')} aria-label={t('sourcingResetHistory')} onClick={() => { if (skill) { setError(undefined); setConfirmation({ kind: 'reset-history', skill }) } }}><ui.IconRefreshOutlineRegular size={12} aria-hidden="true" />{t('sourcingResetHistoryShort')}</Button>
               </div>
              </div>
            </div>
             <div className="vc-sourcing-command-body">
               {missingVisualSample && <p className="vc-notice" role="status">{t('sourcingVisualNeedsSample')}</p>}
             </div>
           </form>
                     {run && <section className="vc-sourcing-run-strip" data-expanded={runStripExpanded || undefined} aria-label={run.query}>
             <div className="vc-sourcing-run-summary">
               <div className="vc-sourcing-run-meta">
                 <StateDot state={runDotStates[run.status]} /><span className="vc-sourcing-run-status">{t(runLabels[run.status])}</span>
                 {run.targetPassedCount !== undefined && <span className="vc-sourcing-target-progress" role="status">{t(run.status === 'complete' ? passed.length >= run.targetPassedCount ? 'sourcingTargetReached' : 'sourcingTargetLimit' : 'sourcingTargetProgress').replace('{passed}', String(passed.length)).replace('{target}', String(run.targetPassedCount))}</span>}
                 <span className="vc-sourcing-run-sep" aria-hidden="true">·</span><span className="vc-sourcing-run-skill" title={run.skill.criteria.name}>{run.skill.criteria.name}</span>
                 {(run.skippedDuplicateCount ?? 0) > 0 && <Tag className="vc-sourcing-skipped-tag" tone="neutral">{withValue(t, 'sourcingSkippedDuplicates', run.skippedDuplicateCount ?? 0, 'count')}</Tag>}
                 {run.allowDuplicates && <Tag tone="neutral">{t('sourcingAllowDuplicatesBadge')}</Tag>}
                 {run.autoCrop && <Tag tone="info">{t('sourcingAutoCropActive')}</Tag>}
                 {run.autoCropIssue && <Tag tone="danger">{t('sourcingCropStageFailed')}</Tag>}
               </div>
               <div className="vc-sourcing-run-bar-controls">
                 {showSelection && <div className="vc-sourcing-row vc-sourcing-selection">
                   <small role="status">{withValue(t, 'sourcingSelected', selectedIds.length, 'count')}</small>
                   {selectedIds.length > 0 && <Button size="sm" variant="ghost" disabled={working} onClick={() => { setSelected(new Set()); setSelectionMode(false) }}>{t('sourcingClearSelection')}</Button>}
                   {selectionMode && !selectedIds.length && <Button size="sm" variant="ghost" disabled={working} onClick={() => setSelectionMode(false)}>{t('sourcingExitSelection')}</Button>}
                   <Button size="sm" variant="primary" disabled={working || run.status === 'running' || !selectedIds.length} onClick={() => { setError(undefined); setConfirmation({ kind: 'handoff', run, candidateIds: selectedIds, name: run.query }) }}>{t('sourcingCreateBatch')}</Button>
                 </div>}
                 {run.status === 'running' && <Button size="sm" variant="outline" disabled={working} onClick={() => { void runAction('stop') }}>{t('sourcingStop')}</Button>}
                 {run.autoCropRunId && <Button size="sm" variant="outline" disabled={working} onClick={() => onHandoff(run.autoCropRunId!)}>{t('sourcingOpenAutoCrop')}</Button>}
                 <RunActionsMenu run={run} passedCount={passed.length} selectedCount={selectedIds.length} working={working} t={t} onSelect={action => {
                   if (action === 'select-passed') { setSelectionMode(true); setSelected(new Set(passed.map(candidate => candidate.id))) }
                   else if (action === 'clear-selection') { setSelected(new Set()); setSelectionMode(false) }
                   else if (action === 'more') void runAction('more')
                   else if (action === 'delete') { setError(undefined); setConfirmation({ kind: 'delete', run }) }
                 }} />
                 <Button type="button" size="sm" variant="ghost" className="vc-sourcing-run-expand-btn" aria-expanded={runStripExpanded} aria-label={t(runStripExpanded ? 'sourcingRunDetailsCollapse' : 'sourcingRunDetailsExpand')} title={t(runStripExpanded ? 'sourcingRunDetailsCollapse' : 'sourcingRunDetailsExpand')} onClick={() => setRunStripExpanded(current => !current)}>{runStripExpanded ? <ui.IconChevronUpOutlineRegular size={14} /> : <ui.IconChevronDownOutlineRegular size={14} />}</Button>
               </div>
             </div>
             {runStripExpanded && <div className="vc-sourcing-run-details">
               <div className="vc-sourcing-run-detail-tags"><Tag tone="neutral">{t(modeLabels[run.mode])}</Tag>{run.searchMode && <Tag tone="neutral">{t(searchModeLabels[run.searchMode])}</Tag>}<span className="vc-sourcing-run-query" title={run.query}>{run.query}</span>{!showSelection && passed.length > 0 && <small className="vc-sourcing-muted">{t('sourcingSelectHint')}</small>}</div>
               <div className="vc-sourcing-run-detail-actions">
                 <Button size="sm" variant="ghost" disabled={working || !passed.length || selectedIds.length === passed.length} onClick={() => { setSelectionMode(true); setSelected(new Set(passed.map(candidate => candidate.id))) }}>{t('sourcingSelectPassed')}</Button>
                 {run.hasMore && run.status === 'complete' && <Button size="sm" variant="outline" disabled={working} onClick={() => { void runAction('more') }}>{t('sourcingMore')}</Button>}
                 {run.status !== 'running' && <Button size="sm" variant="ghost" disabled={working} onClick={() => { setError(undefined); setConfirmation({ kind: 'delete', run }) }}>{t('sourcingDeleteRun')}</Button>}
               </div>
             </div>}
           </section>}
          <section className="vc-sourcing-stack vc-sourcing-results" aria-label={t('sourcingResults')}>
            <div className="vc-sourcing-gallery-bar">
              <h3>{t('sourcingResults')}</h3>

            </div>
            {run && <div className="vc-sourcing-stack vc-sourcing-filter-bar">
              <SegmentedTabs className="vc-sourcing-status-tabs" size="sm" label={t('sourcingReviewStatus')} value={filter} onChange={setFilter} items={statusItems} />
             <div className="vc-sourcing-filters vc-sourcing-potential-filters" role="group" aria-label={t('sourcingPotential')}>{potentialFilters.map(key =>
               <Button key={key} size="sm" variant="ghost" aria-pressed={potentialFilter === key} onClick={() => setPotentialFilter(key)}>{t(potentialLabels[key])} <span className="vc-sourcing-count">{key === 'all' ? forStatus.length : forStatus.filter(candidate => candidate.review?.adaptation?.potential === key).length}</span></Button>)}</div>
            </div>}
            <div id={resultsPanelId} role="tabpanel" aria-labelledby={`${statusTabsId}-${filter}`}>
                         {(candidates.length > 0 || runStatus === 'running') && <ul ref={candidateGrid} className="vc-sourcing-results-grid">
               {runStatus === 'running' && (candidates.length ? ['live'] : ['initial-a', 'initial-b', 'initial-c', 'initial-d', 'initial-e', 'initial-f']).map((id, index) => <li key={id} className="vc-sourcing-candidate-placeholder" data-sourcing-deck={index === 0 || undefined} data-searching={index === 0 || undefined} data-active={searchActive || undefined} role="status" aria-label={t('sourcingPending')}>
                 <div className="vc-sourcing-placeholder-media">
                   <ui.ImageGenerationSkeleton active={searchActive} />

                 </div>
                 <div className="vc-sourcing-placeholder-body" aria-hidden="true">
                   <span className="vc-sourcing-placeholder-line vc-sourcing-placeholder-title" />
                   <div className="vc-sourcing-placeholder-meta"><span className="vc-sourcing-placeholder-pill" /><span className="vc-sourcing-placeholder-note" /></div>
                 </div>
                 <div className="vc-sourcing-placeholder-footer" aria-hidden="true">
                   <span className="vc-sourcing-placeholder-action" />
                   <span className="vc-sourcing-placeholder-dot" />
                 </div>
               </li>)}
               {candidates.map(candidate => <CandidateCard key={candidate.id} active={searchActive} hidden={!visibleIds.has(candidate.id)} candidate={candidate} selectionMode={showSelection} canSelectAny={passed.length > 0} onContextSelect={() => handleCardContextSelect(candidate)} t={t} inspectorId={inspectorId} inspected={inspected?.id === candidate.id} selected={selected.has(candidate.id)} disabled={working} running={runStatus === 'running'} autoCrop={run?.autoCrop === true} related={relatedState(candidate)}
               onAccept={candidate => { void runAction('accept', candidate) }} onAcceptClarity={candidate => { void runAction('accept-clarity', candidate) }} onRelated={candidate => { void startRelated(candidate) }} onInspect={() => openInspector(candidate)} onSelect={checked => updateSelection(candidate.id, checked)} />)}</ul>}
             {!visibleCandidates.length && runStatus !== 'running' && <div className="vc-sourcing-empty"><span className="vc-sourcing-empty-icon" aria-hidden="true"><ui.IconSearchOutlineRegular size={20} /></span><p>{run && !run.candidates.length && (run.skippedDuplicateCount ?? 0) > 0 ? withValue(t, 'sourcingAllSkippedEmpty', run.skippedDuplicateCount ?? 0, 'count') : t(!run ? 'sourcingEmptySearch' : run.candidates.length ? 'sourcingNoMatches' : 'sourcingEmptyResults')}</p></div>}</div>
</section>
        </div>
        <Inspector active={searchActive} open={inspectorOpen} width={inspectorWidth} maxWidth={maxInspectorWidth} dragging={inspectorDragging} onWidthChange={setInspectorWidth} onDraggingChange={setInspectorDragging} candidate={inspected} runs={runsView?.runs ?? []} runsError={runsError} loading={!runsView && !runsError} selectedRunId={currentRunId} runningCount={runningCount}
          autoCrop={run?.autoCrop === true} t={t} pending={pending} running={runStatus === 'running'} related={relatedState(inspected)} id={inspectorId} heading={bindInspectorHeading} onSelectRun={handleSelectRun} onExecution={setExecutionRun}
          onStopRun={target => { void runAction('stop', undefined, target) }} onDeleteRun={target => { setError(undefined); setConfirmation({ kind: 'delete', run: target }) }} onBatchDeleteRuns={targets => { setError(undefined); setConfirmation({ kind: 'batch-delete', runs: targets }) }} onRetryRuns={() => setRunsRefresh(value => value + 1)}
          onClose={closeInspector} onBackToSessions={backToSessions} onRelated={candidate => { void startRelated(candidate) }} onAccept={candidate => { void runAction('accept', candidate) }} onAcceptClarity={candidate => { void runAction('accept-clarity', candidate) }} />
        {floatingNotices.length > 0 && <div className="vc-sourcing-toast-stack" aria-live="polite">
          {floatingNotices.map(notice => <div key={notice.key} className="vc-notice vc-sourcing-toast" data-tone={notice.tone} role={notice.role}>
            <span className="vc-sourcing-toast-dot" aria-hidden="true" />
            <div className="vc-sourcing-toast-body">
              <span className="vc-sourcing-toast-text">{notice.text}</span>
              {notice.action && <div className="vc-sourcing-toast-actions">{notice.action}</div>}
            </div>
            <Button type="button" size="sm" variant="ghost" className="vc-sourcing-toast-close" aria-label={t('close')} title={t('close')} onClick={notice.onDismiss}>
              <ui.IconCloseOutlineRegular size={14} aria-hidden="true" />
            </Button>
          </div>)}
        </div>}
      </div>
      <div className="vc-sourcing-view" hidden={view !== 'skills'}>
        {skillsError && <div className="vc-notice vc-sourcing-row" role="alert">{t('sourcingSkillReadError')}<Button size="sm" onClick={() => setSkillsRefresh(value => value + 1)}>{t('retry')}</Button></div>}
        {skillsView ? <SourcingSkills skills={skillsView.skills} actions={actions} t={t} onChanged={updateSkill} onRefresh={() => setSkillsRefresh(value => value + 1)}
          onDeleted={id => setSkillsView(current => current && { ...current, skills: current.skills.filter(item => item.id !== id) })}
          onUseSkill={chosen => { setSkillId(chosen.id); setPhrase(undefined); setSeedImageId(''); setHistoryNotice(undefined); onSearch() }} />
          : !skillsError && <div className="vc-sourcing-page vc-workbench-skeleton" role="status" aria-label={t('workbenchLoading')}>
            <div className="vc-workbench-skeleton-topbar" aria-hidden="true">
              <span className="vc-skeleton-fill vc-workbench-sk-heading" />
              <div className="vc-workbench-skeleton-actions">
                <span className="vc-skeleton-fill vc-workbench-sk-btn" />
                <span className="vc-skeleton-fill vc-workbench-sk-btn" />
              </div>
            </div>
            <div className="vc-workbench-skeleton-split" aria-hidden="true">
              <div className="vc-workbench-skeleton-list">
                {['k-1', 'k-2', 'k-3', 'k-4'].map(id => <div key={id} className="vc-workbench-skeleton-list-item">
                  <span className="vc-skeleton-fill vc-sourcing-sk-title" />
                  <span className="vc-skeleton-fill vc-sourcing-sk-line-short" />
                </div>)}
              </div>
              <div className="vc-workbench-skeleton-panel">
                <span className="vc-skeleton-fill vc-workbench-sk-heading" />
                <span className="vc-skeleton-fill vc-workbench-sk-field" />
                <span className="vc-skeleton-fill vc-workbench-sk-textarea" />
              </div>
            </div>
          </div>}
      </div>
      {historyOpen && view === 'search' && <SourcingHistoryModal invoke={invoke} skills={skillsView?.skills ?? []} t={t} onClose={() => setHistoryOpen(false)} />}
      {executionRun && view === 'search' && <SourcingExecutionModal key={executionRun.id} run={runsView?.runs.find(item => item.id === executionRun.id) ?? executionRun} invoke={invoke} follow={actions.followSourcingExecution} t={t} onClose={() => setExecutionRun(undefined)} {...(renderFactorySlot ? { renderFactorySlot } : {})} />}
      {run && view === 'search' && !confirmation && (run.issue === 'storage-limit-exceeded' || run.autoCropIssue === 'storage-limit-exceeded') && !dismissedStorageRuns.has(run.id) && <Modal open className="vc-sourcing-confirm-modal" title={t('sourcingStorageLimitTitle')} closeLabel={t('close')} onClose={() => setDismissedStorageRuns(current => new Set([...current, run.id]))} footer={<div className="vc-sourcing-row">
        <Button variant="outline" onClick={() => setDismissedStorageRuns(current => new Set([...current, run.id]))}>{t('sourcingDismiss')}</Button>
        {onOpenStorageSettings && <Button variant="primary" data-modal-autofocus onClick={() => { setDismissedStorageRuns(current => new Set([...current, run.id])); onOpenStorageSettings() }}>{t('sourcingGoToStorageSettings')}</Button>}
      </div>}>
        <p>{t('sourcingStorageLimitBody')}</p>
      </Modal>}
      {confirmation && view === 'search' && <Modal open className="vc-sourcing-confirm-modal" title={t(confirmation.kind === 'reset-history' ? 'sourcingResetHistory' : confirmation.kind === 'delete' ? 'sourcingDeleteRun' : confirmation.kind === 'batch-delete' ? 'sourcingBatchDeleteTitle' : 'sourcingCreateBatch')} closeLabel={t('close')} onClose={closeConfirmation} footer={<div className="vc-sourcing-row">
        <Button variant="outline" disabled={working} data-modal-autofocus={confirmation.kind !== 'handoff' || undefined} onClick={closeConfirmation}>{t('cancel')}</Button>
        <Button variant="primary" disabled={working || (confirmation.kind === 'handoff' && !confirmation.name.trim())} onClick={() => { void confirm() }}>{working && <StateDot state="ongoing" />}{t(confirmation.kind === 'reset-history' ? 'sourcingResetHistory' : confirmation.kind === 'delete' ? 'sourcingDeleteRun' : confirmation.kind === 'batch-delete' ? 'sourcingBatchDelete' : 'sourcingCreateBatch')}</Button>
      </div>}>
        {confirmation.kind === 'reset-history' ? <p>{withValue(t, 'sourcingResetHistoryConfirm', confirmation.skill.criteria.name, 'name')}</p>
          : confirmation.kind === 'delete' ? <div className="vc-sourcing-stack"><p>{withValue(t, 'sourcingDeleteRunConfirm', confirmation.run.query, 'name')}</p><Checkbox checked={confirmation.preserveHistory ?? true} disabled={working} onChange={preserveHistory => setConfirmation({ ...confirmation, preserveHistory })} label={t('sourcingPreserveHistory')} /><p className="vc-sourcing-muted">{t('sourcingPreserveHistoryHint')}</p></div>
          : confirmation.kind === 'batch-delete' ? <div className="vc-sourcing-stack"><p>{withValue(t, 'sourcingBatchDeleteConfirm', confirmation.runs.length, 'count')}</p><Checkbox checked={confirmation.preserveHistory ?? true} disabled={working} onChange={preserveHistory => setConfirmation({ ...confirmation, preserveHistory })} label={t('sourcingPreserveHistory')} /><p className="vc-sourcing-muted">{t('sourcingPreserveHistoryHint')}</p></div>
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
