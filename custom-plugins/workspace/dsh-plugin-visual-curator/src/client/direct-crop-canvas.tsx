/** @jsxRuntime classic */
/** @jsx React.createElement */
/** @jsxFrag React.Fragment */
/** Direct image flows compose the existing cards, edge animation and durable canvas layout. */
import { createWorkflowNodeHeader } from './workflow-node-header.tsx'
import { ReactFlow, Background, MiniMap, Panel, Handle, Position, type Node, type NodeProps, type ReactFlowInstance } from '@xyflow/react'
import type { ReactNode } from 'react'
import type { PropsRenderFactories } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { ServerTransferView } from '../shared/server-queue.ts'
import type { DirectCropBatch } from '../shared/direct-crop.ts'
import type { CropTestProposal } from '../shared/crop-test.ts'
import type { WallpaperPreparationItem } from '../shared/wallpaper-preparation.ts'
import type { WorkbenchText } from './workbench-locale.ts'
import { wallpaperImageWorkStatus, type WallpaperItem } from '../shared/wallpaper.ts'
import { createWallpaperCanvas, type WallpaperInvoke } from './wallpaper-canvas.tsx'
import { createWorkflowCanvasLayout, imageWorkflowCardWidth } from './workflow-canvas-layout.ts'
import { computeStaggeredDagLayout } from './workflow-dag-layout.ts'
import { createWorkflowEdge, workflowReworkEdge, type WorkflowEdge } from './workflow-edge.tsx'
import { imageWorkflowStages, imageWorkflowConnections, imageWorkflowGroups, imageWorkflowStagePhase, imageWorkflowStageReached, imageWorkflowWindow, imageWorkflowRework, fixedImageWorkflowNodeId, type ImageWorkflowStage } from './workflow-image-branches.ts'
import { workflowFocusStep, workflowPhaseKeys, type WallpaperStep, type WorkflowPhase } from './workflow-node-state.ts'
import type { WallpaperLiveConversation } from './wallpaper-live-conversation.ts'
import { createWallpaperStageReasoning, preparationModelStage, wallpaperStageModelActivity, type WallpaperWorkerSession } from './wallpaper-stage-reasoning.tsx'
import { createWallpaperExecutionSession, wallpaperExecutionSessions, type WallpaperExecutionRole } from './wallpaper-execution-session.tsx'

type CropTestPhase = NonNullable<WallpaperItem['cropTest']>['phase']
type CropTestStage = 'original' | 'planning' | 'rendering'
type PreparationSessionView = WallpaperExecutionRole
type DirectCanvasStep = { stage: ImageWorkflowStage; kind: WallpaperStep | 'decision'; title: Parameters<WorkbenchText>[0] }
const cropTestPhaseKeys = {
  queued: 'directCropQueued', analyzing: 'cropTestAnalyzing', checking: 'cropTestChecking', cropping: 'cropTestCropping',
  ready: 'cropTestReady', 'source-clipped': 'cropTestSourceClipped', 'needs-expansion': 'cropTestNeedsExpansion', 'needs-evidence': 'cropTestNeedsEvidence', failed: 'cropTestFailed',
} as const satisfies Record<CropTestPhase, Parameters<WorkbenchText>[0]>
const cropTestSteps = [
  { stage: 'original', kind: 'downloading', title: 'cropTestOriginal' },
  { stage: 'planning', kind: 'planning', title: 'cropTestDecision' },
  { stage: 'rendering', kind: 'rendering', title: 'cropTestResult' },
] as const
const preparationSteps = [
  cropTestSteps[0],
  { stage: 'planning', kind: 'planning', title: 'preparationPreviewEvidence' },
  { stage: 'rendering', kind: 'rendering', title: 'preparationPreviewOutput' },
] as const
const preparationPhaseKeys = {
  queued: 'directCropQueued', observing: 'cropTestAnalyzing', checking: 'cropTestChecking', cropping: 'cropTestCropping',
  'planning-expansion': 'preparationPreviewPlanning', 'waiting-generation': 'preparationPreviewWaitingGeneration', 'crop-ready': 'cropTestReady', 'expansion-ready': 'expansionTestReady',
  'source-clipped': 'cropTestSourceClipped', 'needs-evidence': 'cropTestNeedsEvidence', failed: 'wallpaperFailed',
} as const satisfies Record<WallpaperPreparationItem['phase'], Parameters<WorkbenchText>[0]>
const expansionTestSteps = imageWorkflowStages.slice(0, 4)
const previewQualityReviewSteps = [{ stage: 'reviewing', kind: 'reviewing', title: 'previewQualityReview' }] as const

function previewQualityPhase(item: WallpaperItem | undefined, status: string | undefined): WorkflowPhase {
  if (!item) return 'idle'
  if (item.status === 'passed') return 'completed'
  if (item.status === 'rejected' || item.status === 'needs-review') return 'attention'
  if (item.status === 'technical-failed' || status === 'failed') return 'failed'
  if (item.status === 'cancelled' || status === 'cancelled') return 'cancelled'
  if (status === 'paused' || status === 'interrupted') return 'paused'
  return item.status === 'reviewing' ? 'running' : 'queued'
}

function cropTestStagePhase(stage: ImageWorkflowStage, item: WallpaperItem | undefined, status: string | undefined): WorkflowPhase {
  if (!item) return 'idle'
  const work = item.cropTest
  const paused = status === 'paused' || status === 'interrupted', cancelled = status === 'cancelled' || item.status === 'cancelled'
  if (stage === 'original') {
    if (item.originalId) return 'completed'
    if (cancelled) return 'cancelled'
    if (item.status === 'technical-failed') return 'failed'
    if (paused) return 'paused'
    return item.status === 'downloading' ? 'running' : 'queued'
  }
  if (stage === 'planning') {
    if (work?.phase === 'ready' || work?.phase === 'cropping' || work?.phase === 'failed' && work.crop) return 'completed'
    if (work?.phase === 'needs-evidence' || work?.phase === 'needs-expansion' || work?.phase === 'source-clipped') return 'attention'
    if (work?.phase === 'failed') return 'failed'
  }
  if (stage === 'rendering' && work?.phase === 'ready') return 'completed'
  if (stage === 'rendering' && work?.phase === 'failed' && work.crop) return 'failed'
  if (cancelled) return 'cancelled'
  if (paused) return 'paused'
  if (stage === 'planning' && (work?.phase === 'analyzing' || work?.phase === 'checking') || stage === 'rendering' && work?.phase === 'cropping') return 'running'
  if (stage === 'rendering' && work && ['needs-evidence', 'needs-expansion', 'source-clipped', 'failed'].includes(work.phase)) return 'blocked'
  return 'queued'
}

function preparationStagePhase(stage: ImageWorkflowStage, item: WallpaperItem | undefined, status: string | undefined): WorkflowPhase {
  if (!item || stage === 'original') return cropTestStagePhase(stage, item, status)
  const phase = item.preparation?.phase
  if (phase === 'crop-ready' || phase === 'expansion-ready') return 'completed'
  if (phase === 'source-clipped' || phase === 'needs-evidence') return stage === 'planning' ? 'attention' : 'blocked'
  if (phase === 'waiting-generation') return stage === 'planning' ? 'completed' : 'attention'
  if (phase === 'failed' || status === 'failed') return stage === 'planning' ? 'failed' : 'blocked'
  if (status === 'cancelled' || item.status === 'cancelled') return 'cancelled'
  if (status === 'paused' || status === 'interrupted') return 'paused'
  const modelStage = preparationModelStage(item.preparation)
  if (modelStage === 'rendering') return stage === modelStage ? 'running' : 'completed'
  if (phase === 'cropping' || phase === 'planning-expansion') return stage === 'planning' ? 'completed' : 'running'
  if (phase === 'observing' || phase === 'checking') return stage === 'planning' ? 'running' : 'queued'
  return 'queued'
}

/** @param React Host runtime. @param ui Existing primitives. @returns A standalone crop canvas sharing saved plan and review controls. */
export function createDirectCropCanvas(React: typeof import('react'), ui: typeof import('@deepseek-ai/dsh-client-ui-primitives/client')) {
  const wallpaper = createWallpaperCanvas(React, ui), useLayout = createWorkflowCanvasLayout(React), Wire = createWorkflowEdge(React)
  const StageReasoning = createWallpaperStageReasoning(React, ui)
  const Execution = createWallpaperExecutionSession(React, ui)
  const NodeHeader = createWorkflowNodeHeader(React, ui)
  type Control = ReturnType<typeof wallpaper.useWallpaper>
  type Data = { upload?: ServerTransferView | { status: 'unavailable' } | undefined; onServer?: (() => void) | undefined; control: Control; t: WorkbenchText; kind: WallpaperStep | 'decision'; stage: ImageWorkflowStage; title: string; groupHeading: string | undefined; index: number; phase: WorkflowPhase; upcoming: boolean; previousReview: boolean; collapsed: boolean; preparationPreview: boolean; cropTest: boolean; expansionTest: boolean; previewQualityReview: boolean; modelActivity: ReturnType<typeof wallpaperStageModelActivity>; liveConversation: WallpaperLiveConversation | undefined; renderFactorySlot: PropsRenderFactories['renderFactorySlot']; openSession(role?: PreparationSessionView): void; openWorker(worker: WallpaperWorkerSession): void; toggle(): void }
  type FlowNode = Node<Data, 'direct'>
  type PixelRect = { left: number; top: number; width: number; height: number }
  function CropTestPreview({ src, full, size, label, crop, safe, regions, kind, control, t }: { src: string; full: string; size?: { width: number; height: number } | undefined; label: string; crop?: PixelRect | undefined; safe?: PixelRect | undefined; regions?: readonly Pick<CropTestProposal['subjectRegions'][number], 'name' | 'rect'>[] | undefined; kind: CropTestStage; control: Control; t: WorkbenchText }) {
    const rect = (region: PixelRect, dimensions: NonNullable<typeof size>) => ({ left: `${region.left / dimensions.width * 100}%`, top: `${region.top / dimensions.height * 100}%`, width: `${region.width / dimensions.width * 100}%`, height: `${region.height / dimensions.height * 100}%` })
    return <button type="button" className="vc-crop-test-preview" aria-label={`${t('workflowDownloadPreview')} · ${label}`} onClick={() => control.setPreview(full, { stage: kind, label })} onContextMenu={event => control.openImageMenu(full, event)}>
      <span className="vc-crop-test-image" data-sized={!!size || undefined} style={size ? { width: 208 * size.width / size.height, aspectRatio: `${size.width}/${size.height}` } : undefined}>
      <img src={src} alt="" decoding="async" draggable={false} />
      {crop && size && <span className="vc-crop-test-guide" aria-hidden="true" style={rect(crop, size)} />}
      {safe && size && <span className="vc-crop-test-guide" data-safe aria-hidden="true" style={rect(safe, size)} />}
      {regions?.map((region, index) => <span key={index} className="vc-crop-test-guide" data-subject title={region.name} aria-hidden="true" style={rect({ ...region.rect, left: region.rect.x, top: region.rect.y }, { width: 1, height: 1 })} />)}
    </span></button>
  }
  function CropTestCard({ stage, control, t, phase, openSession, preparationPreview = false, reasoning }: { stage: CropTestStage; control: Control; t: WorkbenchText; phase: WorkflowPhase; openSession(role?: PreparationSessionView): void; preparationPreview?: boolean; reasoning?: ReactNode }) {
    const { value, item, cropTestSession } = control, result = item?.cropTest, preparation = item?.preparation
    if (!value || !item) return <div className="vc-flow-node-body" role="status"><ui.StateDot state="ongoing" />{t('wallpaperLoadingImage')}</div>
    const original = item.originalId ? value.sourceImages[item.originalId] : undefined
    const source = wallpaper.resource(item.originalId ? value.previewResources[item.originalId] ?? value.resources[item.originalId] : undefined) ?? wallpaper.resource(original?.previewPath) ?? wallpaper.resource(control.itemIndex?.[control.offset]?.previewPath)
    const sourceFull = wallpaper.resource(item.originalId ? value.resources[item.originalId] : undefined) ?? source
    const waiting = preparation?.phase === 'waiting-generation'
    const layout = waiting ? item.attempts.at(-1) : undefined
    const locatedId = layout?.layoutAnalysisId ?? layout?.canvasId
    const mask = layout?.maskId ? wallpaper.resource(value.resources[layout.maskId] ?? value.previewResources[layout.maskId]) : undefined
    const artifactId = preparation?.previewId ?? result?.previewId ?? locatedId
    const preview = artifactId ? wallpaper.resource(value.resources[artifactId] ?? value.previewResources[artifactId]) : undefined
    const thumbnail = artifactId ? wallpaper.resource(value.previewResources[artifactId]) ?? preview : undefined
    const nativeSize = artifactId ? value.artifactDimensions?.[artifactId] : undefined
    const statusKey = phase === 'paused' || phase === 'cancelled' ? workflowPhaseKeys[phase] : preparation ? preparationPhaseKeys[preparation.phase] : result ? cropTestPhaseKeys[result.phase] : workflowPhaseKeys[phase]
    const descriptionId = item.errorCode && phase === 'failed' ? item.errorCode : undefined
    const error = descriptionId && <small className="vc-flow-muted">{descriptionId}</small>
    const progress = control.downloads[item.imageVersionId]
    const evidence = result?.checked ?? result?.evidence
    const crop = preparation?.crop ?? result?.crop, regions = preparation?.observation?.objectRoles ?? evidence?.subjectRegions
    const subject = preparation?.observation?.subject ?? evidence?.subjectRegions.filter(region => region.role === 'subject').map(region => region.name).join(' · ')
    const planningEvidence = preparation
      ? preparation.cropChecks.at(-1)?.summary ?? (!preparation.expansion ? preparation.summary : undefined) ?? preparation.observation?.evidence
      : result?.summary ?? evidence?.summary
    const issues = (preparation?.originalEdges ?? evidence?.edges)?.filter(edge => edge.result !== 'clear') ?? []
    const sessions = wallpaperExecutionSessions(control)
    const cropReceipt = sessions?.crop
    const expansionReceipt = sessions?.expansion
    const hasCropSession = Boolean(cropTestSession || cropReceipt)
    const floatingEvidenceAction = stage === 'planning' && preparationPreview && hasCropSession
    const previewLabel = waiting ? 'preparationPreviewPlacement' : preparation?.phase === 'expansion-ready' ? 'expansionTestResult' : 'cropTestResult'
    return <div className="vc-flow-node-body vc-crop-test-card nodrag nopan nowheel" data-evidence-actions={floatingEvidenceAction || undefined}>
      {stage === 'original' && <>
        {source && sourceFull && <CropTestPreview src={source} full={sourceFull} size={original} label={t('cropTestOriginal')} kind={stage} control={control} t={t} />}
        {original && <small className="vc-flow-muted">{original.width} × {original.height} px</small>}
        {progress && <wallpaper.DownloadProgress progress={progress} t={t} />}
      </>}
      {stage === 'planning' && <>
        <div className="vc-crop-test-evidence">
          {source && sourceFull && (crop || regions) && <CropTestPreview src={source} full={sourceFull} size={original} crop={crop} regions={regions} label={t(crop ? 'cropTestSelectedRect' : 'cropTestSubjects')} kind={stage} control={control} t={t} />}
          {!reasoning && <div className="vc-flow-progress" role="status">{phase === 'running' && <ui.StateDot state="ongoing" />}{t(statusKey)}</div>}
          {reasoning}
          {(subject || planningEvidence) && <section className="vc-node-model-conclusion">
            <small>{t('cropTestSummary')}</small>
            {subject && <p>{subject}</p>}
            {(planningEvidence && planningEvidence !== subject || !!regions?.length || !!issues.length) && <details className="vc-gallery-evidence" key={item.imageVersionId}>
              <summary>{t('cropTestConclusionDetails')}</summary>
              {planningEvidence && planningEvidence !== subject && <p>{planningEvidence}</p>}
              {!!regions?.length && <div className="vc-flow-facts"><span>{t('cropTestSubjects')}</span><strong>{regions.map(region => region.name).join(' · ')}</strong></div>}
              {issues.map(edge => <div key={edge.id} className="vc-flow-facts"><span>{t(edge.result === 'unknown' ? 'cropTestEdgeUnknown' : 'cropTestEdgeSubject')}</span><strong>{edge.part ?? edge.id}</strong></div>)}
            </details>}
          </section>}
          {crop && <div className="vc-flow-facts"><span>{t('cropTestSelectedRect')}</span><strong>{crop.left}, {crop.top} · {crop.width} × {crop.height}</strong></div>}
          {floatingEvidenceAction && error}
        </div>
        {hasCropSession && <div className={floatingEvidenceAction ? 'vc-flow-node-actions vc-crop-test-evidence-actions' : 'vc-flow-node-actions'}>
          <ui.Button size="sm" variant="outline" onClick={() => openSession(preparationPreview ? 'crop' : 'root')}>{t(preparationPreview ? 'preparationPreviewCropProcess' : 'cropTestOpenSession')}</ui.Button>
        </div>}
      </>}
      <wallpaper.SourcingNote stage={stage} control={control} t={t} />
      {stage === 'rendering' && (preview && thumbnail ? <>
        <CropTestPreview src={thumbnail} full={preview} size={value.settings} safe={value.settings.safe} label={t(previewLabel)} kind={stage} control={control} t={t} />
        <div className="vc-flow-facts"><strong>{nativeSize && `${nativeSize.width} × ${nativeSize.height} px`}</strong><span className="vc-crop-test-safe-label">{t('cropTestSafeArea')}</span></div>
        {waiting && <div className="vc-flow-facts" role="status"><ui.Tag tone="warning">{t('preparationPreviewWaitingGeneration')}</ui.Tag></div>}
      </> : !reasoning && <div className="vc-flow-progress" role="status">{phase === 'running' && <ui.StateDot state="ongoing" />}{t(phase === 'running' || phase === 'blocked' || phase === 'failed' || phase === 'attention' ? statusKey : workflowPhaseKeys[phase])}</div>)}
      {stage === 'rendering' && reasoning}
      {stage === 'rendering' && preparation?.expansion && <section className="vc-node-model-conclusion">
        <small>{t('cropTestSummary')}</small>
        <p>{preparation.expansion.backgroundBrief.setting}</p>
        {preparation.expansion.summary !== preparation.expansion.backgroundBrief.setting && <details className="vc-gallery-evidence" key={item.imageVersionId}>
          <summary>{t('cropTestConclusionDetails')}</summary><p>{preparation.expansion.summary}</p>
        </details>}
      </section>}
      {stage === 'rendering' && preparation?.historicalPreview && <div className="vc-flow-facts"><ui.Tag tone="info">{t('preparationPreviewHistory')}</ui.Tag></div>}
      {stage === 'rendering' && (mask || expansionReceipt) && <div className="vc-flow-node-actions vc-crop-test-result-actions">
        {mask && <ui.Button size="sm" variant="outline" onClick={() => control.setPreview(mask, { stage, label: t('preparationPreviewMask') })}>{t('preparationPreviewMask')}</ui.Button>}
        {expansionReceipt && <ui.Button size="sm" variant="outline" onClick={() => openSession('expansion')}>{t('preparationPreviewExpansionProcess')}</ui.Button>}
      </div>}
      {!floatingEvidenceAction && error}
    </div>
  }
  function PreviewQualityCard({ control, t, reasoning }: { control: Control; t: WorkbenchText; reasoning?: ReactNode }) {
    const { value, item } = control
    if (!value || !item?.previewReview) return <div className="vc-flow-node-body" role="status"><ui.StateDot state="ongoing" />{t('wallpaperLoadingImage')}</div>
    const review = item.previewReview
    const thumbnail = wallpaper.resource(value.previewResources[review.candidateId])
    const candidate = wallpaper.resource(value.resources[review.candidateId]) ?? thumbnail
    const dimensions = value.artifactDimensions?.[review.candidateId]
    const label = t(review.kind === 'crop' ? 'cropTestResult' : 'expansionTestResult')
    const result = reasoning ? undefined : review.result
    const verdict = result?.verdict
    const checks = result?.checks
    const primaryIssue = checks?.find(check => check.status === 'fail') ?? checks?.find(check => check.status !== 'pass')
    const technical = !reasoning && (!!item.errorCode || item.status === 'technical-failed')
    const coverage = new Intl.NumberFormat(undefined, { style: 'percent', maximumFractionDigits: 2 })
    return <div className="vc-flow-node-body vc-crop-test-card nodrag nopan nowheel" data-preview-quality-card>
      {candidate && <CropTestPreview src={thumbnail ?? candidate} full={candidate} size={value.settings} safe={value.settings.safe} label={label} kind="rendering" control={control} t={t} />}
      {dimensions && <div className="vc-flow-facts"><span>{label}</span><strong>{dimensions.width} × {dimensions.height} px</strong></div>}
      {reasoning}
      {technical ? <wallpaper.ReviewTechnicalIssue item={item} t={t} /> : verdict && <section className="vc-review-card-feedback" data-review-result={verdict} role="status">
        <div><strong>{t(verdict === 'pass' ? 'wallpaperPassed' : verdict === 'reject' ? 'previewQualityReviewRejected' : 'wallpaperAttention')}</strong>
          {primaryIssue && <small>{primaryIssue.name}{primaryIssue.coverage !== undefined ? ` · ${coverage.format(primaryIssue.coverage)}` : ''}</small>}
        </div>
        {primaryIssue?.reason && <p>{primaryIssue.reason}</p>}
      </section>}
      {item.reason && !reasoning && !technical && !checks?.length && <p className="vc-flow-muted">{item.reason}</p>}
      {!!checks?.length && <details className="vc-gallery-evidence" key={item.imageVersionId}><summary>{t(technical ? 'wallpaperPreviousReview' : 'wallpaperReviewCheckDetails')}</summary>
        <ul className="vc-preview-quality-checks">{checks.map((check, index) => <li key={`${check.kind}:${check.name}:${index}`}>
          <div className="vc-flow-facts"><strong>{check.name}</strong>{check.coverage !== undefined && <span>{coverage.format(check.coverage)}</span>}<ui.Tag tone={check.status === 'pass' ? 'neutral' : 'warning'}>{t(check.status === 'pass' ? 'wallpaperSatisfied' : check.status === 'fail' ? 'wallpaperViolated' : 'wallpaperUnknownCheck')}</ui.Tag></div>
          {(technical || check !== primaryIssue) && check.reason && <p>{check.reason}</p>}
        </li>)}</ul>
      </details>}
    </div>
  }
  function Step({ data }: NodeProps<FlowNode>) {
    const testStage = (data.cropTest || data.preparationPreview) && cropTestSteps.find(step => step.stage === data.stage)?.stage
    const { value, item } = data.control
    const reasoning = !data.collapsed && data.phase === 'running' && data.stage !== 'original' && data.stage !== 'geometry'
      ? <StageReasoning key={`${value?.runId}:${item?.imageVersionId}`} activity={data.modelActivity} liveConversation={data.liveConversation} renderFactorySlot={data.renderFactorySlot} t={data.t} onOpenWorker={data.openWorker} /> : undefined
    const sessions = wallpaperExecutionSessions(data.control)
    const executionRole = !testStage && !data.previewQualityReview
      ? data.stage === 'planning' && sessions?.crop ? 'crop' : data.stage === 'rendering' && sessions?.expansion ? 'expansion' : undefined : undefined
    return <section className="vc-flow-node" data-phase={data.phase} data-image-stage={data.stage} data-upcoming={data.upcoming || undefined} data-collapsed={data.collapsed || undefined}>
      <Handle type="target" position={Position.Left} id="in" /><Handle type="source" position={Position.Right} id="out" />
      {data.stage === 'reviewing' && !data.previewQualityReview && [Position.Top, Position.Left, Position.Right].map(side => <Handle key={side} className="vc-workflow-return-port" type="source" position={side} id={`return-${side}`} />)}
      {!data.preparationPreview && !data.cropTest && !data.expansionTest && data.stage === 'rendering' && [Position.Top, Position.Left, Position.Right].map(side => <Handle key={side} className="vc-workflow-return-port" type="target" position={side} id={`rework-${side}`} />)}
      <NodeHeader phase={data.phase} title={data.title} subtitle={data.previousReview ? data.t('wallpaperPreviousReview') + ' · ' + data.control.attempt?.revision : data.upcoming ? data.t(data.stage === 'reviewing' ? 'wallpaperReviewPending' : 'wallpaperNextStep') : data.t(workflowPhaseKeys[data.phase])} ordinal={data.index + 1} collapsed={data.collapsed} onToggle={data.toggle} t={data.t} />
      {!data.collapsed && (data.previewQualityReview ? <PreviewQualityCard control={data.control} t={data.t} reasoning={reasoning} /> : testStage ? <CropTestCard stage={testStage} control={data.control} t={data.t} phase={data.phase} openSession={data.openSession} preparationPreview={data.preparationPreview} reasoning={reasoning} /> : data.kind === 'decision' ? <wallpaper.DecisionCard control={data.control} t={data.t} reasoning={reasoning} /> : data.upcoming ? <wallpaper.UpcomingStepCard control={data.control} stage={data.stage} t={data.t} waitingLabel={data.stage === 'final' ? data.t('wallpaperAwaitingApproval') : undefined} /> : <wallpaper.ImageStepCard kind={data.kind} stage={data.stage} control={data.control} t={data.t} reasoning={reasoning} {...(executionRole ? { onExecution: () => data.openSession(executionRole) } : {})} />)}
      {!data.upcoming && data.stage === 'final' && data.upload && <div className="vc-flow-node-actions vc-server-stage-status"><ui.Tag tone={data.phase === 'attention' || data.phase === 'failed' ? 'warning' : 'neutral'}>{data.t(data.upload.status === 'uploaded' ? data.upload.current === false ? 'serverOldUpload' : 'serverUploaded' : data.upload.status === 'unavailable' ? 'serverTransferUnavailable' : data.upload.status === 'unknown' ? 'serverUnknown' : data.upload.status === 'failed' ? 'serverUploadFailed' : data.upload.status === 'uploading' ? 'serverUploading' : 'serverUploadWaiting')}</ui.Tag>{data.onServer && <ui.Button size="sm" variant="ghost" onClick={data.onServer}>{data.t('serverUploadDetails')}</ui.Button>}</div>}
    </section>
  }
  const nodeTypes = { direct: Step }, edgeTypes = { workflow: Wire }
  /** Omitted visibility keeps a standalone canvas active; false pauses its reads without replacing the canvas instance. */
  return function DirectCropCanvas({ visible = true, refreshKey = 0, onServer, batch, invoke, t, pollMs, pageSize, scope, imageVersionId, onImage, onTask, reviewPreviews, actionPending = false, reviewStarting = false, liveConversation, batchSidebar, renderFactorySlot }: { visible?: boolean; refreshKey?: number; onServer?(): void; batch: DirectCropBatch; invoke: WallpaperInvoke; t: WorkbenchText; pollMs: number; pageSize: number; scope: string; imageVersionId?: string | undefined; onImage(id: string): void; onTask(runId: string): void; reviewPreviews?(runId: string, complete?: true, imageVersionId?: string): void; actionPending?: boolean; reviewStarting?: boolean; liveConversation: WallpaperLiveConversation | undefined; batchSidebar?: import('./wallpaper-batch-sidebar.tsx').WallpaperBatchSidebar | undefined } & PropsRenderFactories) {
    const pane = Execution.usePane(batch.runId)
    const control = wallpaper.useWallpaper(batch, invoke, pollMs, pageSize, refreshKey, 1, undefined, pane.mounted, visible), layout = useLayout(`${scope}:direct:${batch.runId}:progressive-v2`)
    const flow = React.useRef<ReactFlowInstance<FlowNode, WorkflowEdge> | null>(null), restored = React.useRef(false), focusedImage = React.useRef<string | undefined>(undefined)
    const [flowReady, setFlowReady] = React.useState(false)
    const preparationMode = batch.preparationPreview === true
    const testMode = batch.cropTest === true, expansionMode = batch.expansionTest === true, reviewMode = batch.previewQualityReview === true
    const testFlow = preparationMode || testMode || expansionMode || reviewMode
    const legacySession = control.cropTestSession ?? control.value?.expansionSession
    const sessions = wallpaperExecutionSessions(control, batch.sessionId)
    const activeSessionRole = sessions?.[pane.role] ? pane.role : 'root'
    const childTarget = activeSessionRole === 'root' ? undefined : sessions?.[activeSessionRole]
    const sessionOpen = pane.phase === 'open', canvasCovered = !control.value?.batchSession && pane.covered && !!sessions
    const openSession = pane.open
    const openWorker = React.useCallback((worker: WallpaperWorkerSession) => pane.openWorker({ ...worker, imageVersionId: control.item?.imageVersionId }), [pane.openWorker, control.item?.imageVersionId])
    React.useEffect(() => {
      if (!restored.current && control.itemIndex) {
        restored.current = true
        const index = control.itemIndex.findIndex(item => item.imageVersionId === imageVersionId)
        if (index >= 0) control.page(index)
      }
    }, [control.itemIndex, imageVersionId])
    React.useEffect(() => { if (control.item) onImage(control.item.imageVersionId) }, [control.item?.imageVersionId, onImage])
    React.useEffect(() => { if (control.value) onTask(control.value.runId) }, [control.value?.runId, onTask])
    const [history, setHistory] = React.useState<{ image: string; revision: number | undefined; stage: ImageWorkflowStage | undefined } | undefined>()
    const inspected = history?.image === control.item?.imageVersionId && history?.revision === control.attempt?.revision ? history?.stage : undefined
    const navigationLoading = !control.error && control.loading
    const lane = `direct-${batch.runId}`
    const visibleSteps: readonly DirectCanvasStep[] = preparationMode ? preparationSteps : reviewMode ? previewQualityReviewSteps : testMode ? cropTestSteps : expansionMode ? expansionTestSteps : imageWorkflowWindow(control.item, control.attempt, inspected)
    const steps = imageWorkflowGroups(visibleSteps)
    const connections = reviewMode ? [] : testMode || preparationMode ? [{ source: 'original', target: 'planning' }, { source: 'planning', target: 'rendering' }] as const : imageWorkflowConnections(steps.map(step => step.stage), control.item, control.attempt)
    const automatic = computeStaggeredDagLayout(
      steps.map((step, slot) => {
        const id = fixedImageWorkflowNodeId(lane, step.stage)
        return { id, width: layout.measuredDimensions(id)?.width ?? imageWorkflowCardWidth, group: step.group, column: slot }
      }),
      connections.map(({ source, target }) => ({ source: fixedImageWorkflowNodeId(lane, source), target: fixedImageWorkflowNodeId(lane, target) })),
    )
    const nodes: FlowNode[] = steps.flatMap((step, slot) => {
      const index = slot, nodeControl = control
      const modelActivity = control.value && control.item ? wallpaperStageModelActivity(control.value, control.item, step.stage, control.attempt) : undefined
      const upcoming = !modelActivity && !preparationMode && !reviewMode && !testMode && step.stage !== 'decision' && !imageWorkflowStageReached(step.stage, control.item, control.attempt)
      const id = fixedImageWorkflowNodeId(lane, step.stage), measured = layout.measuredDimensions(id), observedPhase = modelActivity ? 'running' : preparationMode ? preparationStagePhase(step.stage, control.item, control.value?.status) : reviewMode ? previewQualityPhase(control.item, control.value?.status) : testMode ? cropTestStagePhase(step.stage, control.item, control.value?.status) : control.item && control.value ? imageWorkflowStagePhase(step.stage, control.item, wallpaperImageWorkStatus(control.value, control.item.imageVersionId), nodeControl.attempt) : 'idle'
      const upload = step.stage === 'final' && batch.origin === 'server' ? control.value?.serverTransfers?.[control.item?.imageVersionId ?? ''] ?? { status: 'unavailable' as const } : undefined
      const phase: WorkflowPhase = upload && observedPhase === 'completed' ? upload.status === 'uploaded' ? upload.current === false ? 'attention' : 'completed' : upload.status === 'failed' ? 'failed' : upload.status === 'unknown' || upload.status === 'unavailable' ? 'attention' : upload.status === 'uploading' ? 'running' : 'queued' : observedPhase
      // Controlled replacements retain observed dimensions so status changes cannot hide measured nodes.
      return [{ id, type: 'direct', ...(measured ? { measured } : {}), position: layout.position(id, step.kind === 'decision' ? 'planning' : step.kind, lane, automatic[id], slot), style: { width: imageWorkflowCardWidth }, dragHandle: '.vc-flow-node-titlebar', data: { upload, onServer, control: nodeControl, t, upcoming, previousReview: false, kind: step.kind, stage: step.stage, groupHeading: step.heading && t(step.heading), title: t(step.stage === 'final' && batch.origin === 'server' ? 'serverFinalStage' : step.title), index, phase, collapsed: !!layout.collapsed?.[id], preparationPreview: preparationMode, cropTest: testMode, expansionTest: expansionMode, previewQualityReview: reviewMode, modelActivity, liveConversation, renderFactorySlot, openSession, openWorker, toggle: () => layout.setCollapsed(current => ({ ...current, [id]: !current[id] })) } }]
    })
    const imageNodeIds = nodes.map(node => node.id).join('|'), [dragging, setDragging] = React.useState(false)
    const focusId = workflowFocusStep(nodes.map(({ id, data }) => ({ id, phase: data.phase, upcoming: data.upcoming, hasModelActivity: !!data.modelActivity })))?.id
    const focusCurrent = () => {
      if (focusId) void flow.current?.fitView({ nodes: [{ id: focusId }], padding: 0.16, maxZoom: 1, duration: 220 })
    }
    React.useEffect(() => { if (!dragging && nodes.every(node => layout.measuredDimensions(node.id))) layout.reconcile(flow.current?.getViewport(), nodes.map(node => node.id), automatic) }, [imageNodeIds, layout.geometryRevision, dragging])
    React.useEffect(() => {
      const imageId = control.item?.imageVersionId
      if (!imageId || !focusId || focusedImage.current === imageId || navigationLoading || dragging || !flowReady || !flow.current || !nodes.every(node => layout.measuredDimensions(node.id))) return
      const center = nodes.findIndex(node => node.id === focusId)
      const visible = nodes.slice(Math.max(0, center - 1), Math.min(nodes.length, center + 2)).map(node => ({ id: node.id }))
      const frame = requestAnimationFrame(() => { focusedImage.current = imageId; void flow.current?.fitView({ nodes: visible, padding: 0.16, maxZoom: 0.9, duration: 220 }) })
      return () => cancelAnimationFrame(frame)
    }, [control.item?.imageVersionId, focusId, imageNodeIds, layout.geometryRevision, navigationLoading, dragging, flowReady])
    const edges: WorkflowEdge[] = connections.map(({ source, target }) => {
      const from = fixedImageWorkflowNodeId(lane, source), to = fixedImageWorkflowNodeId(lane, target)
      const data = nodes.find(node => node.id === to)!.data
      return { id: `direct-edge-${source}-${target}`, source: from, target: to, sourceHandle: 'out', targetHandle: 'in', type: 'workflow', data: { phase: data.upcoming ? 'queued' : data.phase, flowing: !data.upcoming && data.phase === 'running' } }
    })
    const rework = testFlow ? undefined : imageWorkflowRework(control.item, control.value && control.item ? wallpaperImageWorkStatus(control.value, control.item.imageVersionId) : 'created', control.attempt)
    const reviewNode = nodes.find(node => node.data.stage === 'reviewing'), renderNode = nodes.find(node => node.data.stage === 'rendering')
    if (control.attempt && rework && reviewNode && renderNode) {
      const edge = workflowReworkEdge('direct-rework', { source: reviewNode, target: renderNode, nodes }, rework, control.attempt.revision, t)
      const side = edge.data.returnCorridor.side
      edges.push({ ...edge, sourceHandle: `return-${side}`, targetHandle: `rework-${side}` })
    }
    const test = control.item?.cropTest, runStatus = control.value?.status
    const canRetry = !!test && ['failed', 'needs-evidence', 'needs-expansion', 'source-clipped'].includes(test.phase) && (runStatus === 'completed' || runStatus === 'failed')
    const paused = runStatus === 'paused' || runStatus === 'interrupted'
    const pausable = runStatus === 'running' || runStatus === 'created' || runStatus === 'pausing'
    const attention = control.value?.counts.attention ?? 0
    const previewCount = (control.value?.counts[expansionMode ? 'expansion-ready' : 'crop-ready'] ?? 0) + (preparationMode ? control.value?.counts['expansion-ready'] ?? 0 : 0)
    const reviewSource = (testMode || preparationMode || expansionMode) && previewCount > 0 && runStatus === 'completed' ? control.value?.runId : undefined
    const completionRunId = control.value?.runId
    const completionImage = expansionMode && runStatus === 'completed' && control.item?.attempts.at(-1)?.expansionPreview && control.value?.settings.compositionPolicy?.version === 'category-aware-v2' ? control.item.imageVersionId : undefined
    const sessionAction = sessions && <ui.Button ref={pane.toggle} size="sm" variant={sessionOpen && !childTarget ? 'primary' : 'outline'} aria-expanded={sessionOpen} aria-controls={!control.value?.batchSession && sessionOpen ? pane.id : undefined} onClick={() => sessionOpen && !childTarget ? pane.close() : openSession()}>{t('preparationPreviewRoot')}</ui.Button>
    const sessionDebugActions = sessions ? [{ id: 'main-session', label: t('wallpaperOpenMainSession'), onSelect: () => { if (sessionOpen && !childTarget) pane.close(); else openSession() } }] : []
    return <div className="vc-direct-workflow">{testFlow ? <section className="vc-direct-task-status" aria-label={t('directCropStatus')}>
      <div className="vc-direct-status-summary" role="status">
        {runStatus && <ui.Tag tone={runStatus === 'failed' || attention > 0 ? 'warning' : 'neutral'}>{t(runStatus === 'completed' && attention > 0 ? 'wallpaperAttention' : runStatus)}</ui.Tag>}
        {control.value && <wallpaper.TaskElapsed value={control.value} running={pausable || runStatus === 'cancelling'} t={t} />}
        {control.value && <strong>{t(reviewMode ? 'previewQualityReviewCount' : preparationMode || expansionMode ? 'expansionTestPreviewCount' : 'cropTestCroppedCount').replace('{count}', String(reviewMode ? control.value.counts.reviewed ?? 0 : previewCount)).replace('{total}', String(control.value.total))}</strong>}
        {attention > 0 && <span>{t('wallpaperBatchAttention').replace('{count}', String(attention))}</span>}
        {legacySession && <span className="vc-crop-test-model" title={`${legacySession.provider} · ${legacySession.model}`}>{legacySession.model}</span>}
      </div>
      <div className="vc-direct-task-actions">
        {completionImage && completionRunId && reviewPreviews && <ui.Button size="sm" variant="primary" disabled={actionPending || control.busy} onClick={() => reviewPreviews(completionRunId, true, completionImage)}>{t('previewCompletionStart')}</ui.Button>}
        {reviewSource && reviewPreviews && <ui.Button size="sm" variant="outline" disabled={actionPending || control.busy} aria-busy={reviewStarting || undefined} onClick={() => reviewPreviews(reviewSource)}>{t(reviewStarting ? 'previewQualityReviewStarting' : 'previewQualityReviewStart')}</ui.Button>}
        {canRetry && <ui.Button size="sm" variant="outline" disabled={control.busy} onClick={control.retryCropTest}>{t('cropTestRetryImage')}</ui.Button>}
        {pausable && <ui.Button size="sm" variant="outline" disabled={control.busy || runStatus === 'pausing'} onClick={() => control.control('pause')}>{t(runStatus === 'pausing' ? 'wallpaperPausing' : 'wallpaperPause')}</ui.Button>}
        {paused && <ui.Button size="sm" variant="outline" disabled={control.busy} onClick={() => control.control('resume')}>{t(control.batchCommand === 'resume' ? 'wallpaperResuming' : 'wallpaperResume')}</ui.Button>}
        {sessionAction}
      </div>
    </section> : control.value && <wallpaper.TaskStatus control={control} t={t} debugActions={sessionDebugActions} menuTriggerRef={pane.toggle} />}{(testFlow || !control.value) && control.error && <p role="alert" className="vc-notice">{t(testMode ? 'cropTestFailed' : 'wallpaperFailed')}</p>}<div ref={pane.surface} className="vc-workflow-surface" data-loading={navigationLoading || undefined} aria-busy={navigationLoading}><div className="vc-direct-flow" aria-hidden={navigationLoading || canvasCovered || undefined} inert={canvasCovered}>
      <wallpaper.ImageNavigator control={control} t={t} onSelect={() => { restored.current = true }} />
      <div className="vc-workflow-canvas vc-direct-canvas"><ReactFlow<FlowNode, WorkflowEdge> nodes={nodes} edges={edges} nodeTypes={nodeTypes} edgeTypes={edgeTypes} onInit={value => { flow.current = value; setFlowReady(true) }} defaultViewport={layout.initialViewport ?? { x: 64, y: 100, zoom: 0.85 }} minZoom={0.15} maxZoom={1.5} nodesConnectable={false} deleteKeyCode={null} onNodesChange={changes => { for (const change of changes) { if (change.type === 'position' && change.position) layout.move(change.id, change.position); if (change.type === 'dimensions' && change.dimensions) layout.measure(change.id, change.dimensions) } }} onNodeDragStart={() => setDragging(true)} onNodeDragStop={() => { setDragging(false); layout.reconcile(flow.current?.getViewport(), nodes.map(node => node.id), automatic) }} onMoveEnd={(_event, at) => layout.save(at)}>
        <Background gap={24} size={1} /><MiniMap pannable zoomable /><Panel position="bottom-left"><div className="vc-flow-toolbar">{!testFlow && <wallpaper.StepHistory control={control} t={t} value={inspected} onChange={stage => { setHistory(control.item ? { image: control.item.imageVersionId, revision: control.attempt?.revision, stage } : undefined); if (stage) void flow.current?.fitView({ nodes: [{ id: fixedImageWorkflowNodeId(lane, stage) }], padding: 0.15, maxZoom: 1 }) }} />}<div className="vc-flow-camera-controls"><ui.Button size="sm" variant="outline" aria-label={t('directCropZoomOut')} onClick={() => { void flow.current?.zoomOut({ duration: 220 }) }}>−</ui.Button><ui.Button size="sm" variant="outline" className="vc-flow-focus" onClick={focusCurrent}>{t('directCropRestore')}</ui.Button><ui.Button size="sm" variant="outline" aria-label={t('directCropZoomIn')} onClick={() => { void flow.current?.zoomIn({ duration: 220 }) }}>+</ui.Button></div><ui.Button size="sm" variant="outline" onClick={() => { layout.place(automatic, true); layout.reconcile(flow.current?.getViewport(), nodes.map(node => node.id), automatic); requestAnimationFrame(() => { void flow.current?.fitView({ padding: 0.15, maxZoom: 0.9 }) }) }}>{t('workflowArrange')}</ui.Button></div></Panel>
      </ReactFlow></div>
      {preparationMode || testMode || reviewMode ? <wallpaper.ImageDialogs control={control} t={t} /> : <wallpaper.Dialogs control={control} t={t} liveConversation={liveConversation} renderFactorySlot={renderFactorySlot} />}
    </div>{navigationLoading && <div className="vc-canvas-loading" role="status" aria-label={t('wallpaperLoadingImage')}><ui.StateDot state="ongoing" size={18} /></div>}
      <Execution.Pane pane={pane} sessions={sessions} control={control} t={t} liveConversation={liveConversation} batchSidebar={batchSidebar} renderFactorySlot={renderFactorySlot} />
    </div></div>
  }
}
