/** @jsxRuntime classic */
/** @jsx React.createElement */
/** @jsxFrag React.Fragment */
/** Batch summaries and independent image workflows reuse saved task evidence and existing actions. */
import { createPortal } from 'react-dom'
import { createWorkflowNodeHeader } from './workflow-node-header.tsx'
import { createSearchAgentCard, searchCanvasStages, searchCanvasTitles, searchAgentPhase, type SearchCanvasStage } from './search-agent-canvas.tsx'
import { ReactFlow, Background, MiniMap, Handle, Position, Panel, NodeResizer, SelectionMode, useViewport, useReactFlow, useUpdateNodeInternals, type Node, type NodeProps, type ReactFlowInstance } from '@xyflow/react'
import type { ExecutionNavigation, WorkflowLocation } from './workbench-navigation.ts'
import { z } from 'zod'
import { wallpaperVerdict } from '../shared/wallpaper.ts'
import type { WorkbenchProps } from './workbench.tsx'
import type { ImageView, ReferencePageView, StyleView, StyleAnalysisView } from './contract.ts'
import type { AnalysisTask } from '../shared/analysis-process.ts'
import type { GalleryTaskView } from '../shared/gallery-task.ts'
import { galleryTaskActive } from '../shared/gallery-task.ts'
import { analysisActive } from '../shared/analysis-process.ts'
import type { DatasetClientState } from './dataset-store.ts'
import { datasetActive } from './dataset-store.ts'
import type { DatasetEntry } from '../shared/datasets.ts'
import type { SearchBatch } from '../shared/search-batches.ts'
import type { SearchBatchesState, SearchBatchesStore } from './search-batches-store.ts'
import type { SearchLaunchDraft } from './search-launch-store.ts'
import type { SearchLaunchView } from '../shared/search-launch.ts'
import type { WorkflowHistoryTarget } from '../shared/workflow-history.ts'
import { preferredWorkflowBatch, workflowWallpaperPhase, workflowBatchPhase, workflowReferencePhase, workflowLaunchPhase, workflowSearchStage } from './workflow-current-task.ts'
import { createWorkflowEdge, workflowReworkEdge, type WorkflowEdge } from './workflow-edge.tsx'
import { wallpaperStage, workflowFocusStep, workflowPhase, workflowPhaseKeys, type WorkflowPhase, type WallpaperStep } from './workflow-node-state.ts'
import { createCanvasStyleSidebar } from './canvas-style-sidebar.tsx'
import type { WorkbenchText } from './workbench-locale.ts'
import { safeResourcePath } from './store.ts'
import { createImageGallery } from './image-gallery.tsx'
import { createReferencePreview } from './reference-preview.tsx'
import { createSelectField } from './select-field.tsx'
import { createWorkflowCanvasLayout, imageWorkflowCardWidth, type WorkflowNodeKind } from './workflow-canvas-layout.ts'
import { buildStageEdges, computeStageTrunkRatios, computeStaggeredDagLayout, EXPAND_BRANCH_STEP, MAX_EXPANDED_BRANCHES, partitionStageBranches, STACK_COLLAPSE_THRESHOLD } from './workflow-dag-layout.ts'
import { createWorkflowStackedNode, type StackedDeckMeta } from './workflow-stacked-node.tsx'
import { wallpaperImageWorkStatus } from '../shared/wallpaper.ts'
import { createWallpaperCanvas, type WallpaperInvoke } from './wallpaper-canvas.tsx'
import { createWallpaperStageReasoning, wallpaperStageModelActivity, type WallpaperWorkerSession } from './wallpaper-stage-reasoning.tsx'
import { createWallpaperExecutionSession, wallpaperExecutionSessions, type WallpaperExecutionRole } from './wallpaper-execution-session.tsx'
import type { MenuEntry } from '@deepseek-ai/dsh-client-ui-primitives'
import { imageWorkflowWindow, imageWorkflowGroups, imageWorkflowRework, imageWorkflowStageReached, fixedImageWorkflowNodeId, imageWorkflowPresentationStages, imageWorkflowConnections, type ImageWorkflowStage, planningImageLane, imageWorkflowPhase, imageWorkflowStagePhase } from './workflow-image-branches.ts'
type WallpaperController = ReturnType<ReturnType<typeof createWallpaperCanvas>['useWallpaper']>

/** Current collection and task actions; historical nodes use the task's frozen source metadata. */
export interface AutomaticWorkflowContext {
  batchPickerId?: string | undefined
  actionsTargetId?: string | undefined
  style: StyleView; referenceImages: ImageView[]; referencePage: Pick<ReferencePageView, 'total' | 'counts'> | undefined
  referenceTask: GalleryTaskView | undefined; analysis: AnalysisTask | StyleAnalysisView | undefined
  busy: boolean; canSearch: boolean; useDatasets: WorkbenchProps['useDatasets']
  onReferences(): void; onAnalyze(): void; onAnalysis(runId: string): void
  onDatasets(id?: string): void; onRefreshDatasets(): void; onGenerateDataset(): void; onOrganize(): void; onSearch(notes?: string): void
  onCrop(batch: SearchBatch, imageId: string): Promise<void>
  wallpaper?: WallpaperInvoke; onWallpaperSearch?(notes?: string): void; pollIntervalMs?: number
  liveConversation?: WorkbenchProps['actions']['liveConversation']; batchSidebar?: WorkbenchProps['actions']['batchSidebar']; renderFactorySlot?: WorkbenchProps['renderFactorySlot']
  useLaunches: WorkbenchProps['useLaunches']; launches: WorkbenchProps['actions']['launches']
  profileActions: Pick<WorkbenchProps['actions'], 'execute' | 'reconcileProfile'>; onProfile(): void
}

/** Narrow result observation remains independent of the selected task Session. */
export interface AutomaticWorkflowProps {
  navigation?: ExecutionNavigation | undefined
  onNavigate?(value: Omit<ExecutionNavigation, 'serial'>): void
  onLocation?(value: WorkflowLocation): void
  styleId: string; pageSize?: number; t: WorkbenchText; workflow: AutomaticWorkflowContext
  useBatches<T>(select: (state: SearchBatchesState) => T): T
  actions: Pick<SearchBatchesStore, 'watch' | 'select' | 'refresh' | 'more' | 'moreImages' | 'remove' | 'removeWorkflow'>
  onOpen(runId: string, sessionId?: string): Promise<void>
}

const preparedSession = (launch: { stage: string; sessionId?: string | undefined; sessionReady?: boolean | undefined }) => launch.sessionReady === false || ['preparing', 'creating-session', 'unknown', 'rejected'].includes(launch.stage) ? undefined : launch.sessionId
type LaunchCard = { id: string; input: SearchLaunchDraft; stage: SearchLaunchView['stage'] | 'unknown' | 'rejected'; status: string; sessionId?: string; sessionReady?: boolean; runIds?: string[]; runStatus?: string; stopping?: boolean; createdAt?: string; errorCode?: string }
type Lane = { id: string; batch?: SearchBatch; launch?: LaunchCard }
type Removal = { target: WorkflowHistoryTarget; label: string; active: boolean; operationId: string }
type NodeData = {
  searchStage?: SearchCanvasStage
  searchOrdinal?: number
  searchTaskId?: string | undefined
  searchBranchSuffix?: string | undefined
  stacked?: StackedDeckMeta | undefined
  attemptBadge?: string | undefined
  groupHeading?: string | undefined
  image?: { id: string; index: number; stage: ImageWorkflowStage; ordinal?: number; upcoming?: boolean; previousReview?: boolean }
  modelActivity?: ReturnType<typeof wallpaperStageModelActivity>
  upcoming?: boolean; processing?: boolean; finals?: boolean
  kind: WorkflowNodeKind | 'decision'; phase: WorkflowPhase; size: { width: number; height?: number | undefined }; resize(value: { width: number; height: number }): void; beginResize(): void; endResize(): void; resetSize(): void; laneId: string; label: string; launch: LaunchCard | undefined; focused: boolean; collapsed: boolean; collapse(): void; focus(): void; settings(): void; context: AutomaticWorkflowContext; t: WorkbenchText; dataset: DatasetEntry | undefined
  datasets: DatasetClientState; batch: SearchBatch | undefined; loading: boolean; opening: boolean; refreshKey: number; pageSize: number
  preview(imageId: string): void; resume(): void; open(): void; crop(imageId: string): void; remove(): void; moreImages(): Promise<void>
  deleting: boolean; hasInput: boolean; hasOutput: boolean; wallpaper: WallpaperController
  openExecution(role: WallpaperExecutionRole): void
  openWorker(worker: WallpaperWorkerSession): void
  appearances: Set<string>
  receiving: boolean; ports?: { id: string; type: 'source' | 'target'; side: Position; phase: WorkflowPhase }[]
}
type FlowNode = Node<NodeData>

const activeTask = (status: string) => ['created', 'running', 'pausing', 'cancelling'].includes(status)
const removable = (status: string) => ['completed', 'failed', 'cancelled'].includes(status)
const stoppableLaunch = (launch: LaunchCard) => !launch.stopping && ['working', 'accepted'].includes(launch.status)
function nodePhase(data: Pick<NodeData, 'kind' | 'context' | 'batch' | 'dataset' | 'launch' | 'focused' | 'wallpaper'>): WorkflowPhase {
  const { kind, batch, context, dataset, launch } = data
  if (kind === 'downloading' || kind === 'planning' || kind === 'rendering' || kind === 'reviewing') {
    const detail = data.focused ? data.wallpaper.value : null, summary = batch?.wallpaper
    if (detail) return wallpaperStage(kind, detail.status, detail.total, detail.counts).phase
    if (summary) return wallpaperStage(kind, summary.status, summary.total, summary.counts ?? { planned: summary.planned, rendered: summary.rendered, reviewed: summary.reviewed, passed: summary.passed }).phase
    if (batch?.postProcessingError) return kind === 'downloading' ? 'failed' : 'blocked'
    if (batch?.status === 'cancelled') return 'cancelled'
    if (batch?.status === 'failed' || batch?.status === 'completed' && !batch.matched) return 'blocked'
    return 'queued'
  }
  if (kind === 'results') return batch ? workflowPhase(batch.status) : launch && ['working', 'accepted'].includes(launch.status) ? workflowLaunchPhase(launch) : launch?.status === 'unknown' ? 'attention' : launch?.status === 'rejected' ? 'failed' : workflowPhase(launch?.status)
  if (kind === 'dataset') {
    if (launch?.stage === 'preparing-dataset' && launch.status === 'working') return 'running'
    if (!batch && !launch) {
      if (context.analysis && analysisActive(context.analysis.status)) return activeTask(context.analysis.status) && context.analysis.total > 0 && context.analysis.observed >= context.analysis.total ? 'running' : 'queued'
      if (context.referenceTask && galleryTaskActive(context.referenceTask.status)) return 'queued'
      if (!dataset && context.analysis?.status === 'failed') return 'blocked'
    }
    return dataset ? workflowPhase(dataset.status) : 'queued'
  }
  if (batch?.workflowSource) return 'completed'
  const current = context.referenceTask && galleryTaskActive(context.referenceTask.status) ? 'running' : workflowPhase(context.analysis?.status)
  return workflowReferencePhase(current, launch?.input.modelProfileId, context.style.modelProfile?.id, dataset)
}
const portPhaseRank: Record<WorkflowPhase, number> = {
  failed: 8,
  attention: 7,
  running: 6,
  blocked: 5,
  paused: 4,
  queued: 3,
  completed: 2,
  cancelled: 1,
  idle: 0,
}

function registerPort(node: FlowNode, type: 'source' | 'target', side: Position, phase: WorkflowPhase): string {
  const id = `${type}-${side}`
  const ports = node.data.ports ?? (node.data.ports = [])
  const existing = ports.find(port => port.id === id)
  if (existing) {
    if (portPhaseRank[phase] > portPhaseRank[existing.phase]) existing.phase = phase
    return id
  }
  ports.push({ id, type, side, phase })
  return id
}

function connection(id: string, source: string, target: string, phase: WorkflowPhase, waitingForInput = false, trunkRatio?: number): WorkflowEdge {
  const flowing = phase === 'running' || waitingForInput
  return { id, source, target, type: 'workflow', data: { phase, flowing, ...(trunkRatio === undefined ? {} : { trunkRatio }) } }
}

function connectPorts(nodes: FlowNode[], edges: WorkflowEdge[], epoch: number) {
  const lookup = new Map(nodes.map(node => [node.id, node]))
  for (const node of nodes) node.data.ports = []
  for (const edge of edges) {
    const source = lookup.get(edge.source), target = lookup.get(edge.target)
    if (!edge.data || !source || !target) continue
    edge.data.motionEpoch = epoch
    const width = source.data.size.width, height = source.measured?.height ?? source.data.size.height ?? 260
    const targetWidth = target.data.size.width, targetHeight = target.measured?.height ?? target.data.size.height ?? 260
    const dx = target.position.x + targetWidth / 2 - source.position.x - width / 2
    const dy = target.position.y + targetHeight / 2 - source.position.y - height / 2
    const horizontalGap = Math.abs(dx) - (width + targetWidth) / 2, verticalGap = Math.abs(dy) - (height + targetHeight) / 2
    const vertical = horizontalGap <= 0 && verticalGap > 24
    const side = edge.data.returnCorridor?.side
    const returnSide = side === 'top' ? Position.Top : side === 'left' ? Position.Left : side === 'right' ? Position.Right : undefined
    const from = returnSide ?? (vertical ? dy >= 0 ? Position.Bottom : Position.Top : dx >= 0 ? Position.Right : Position.Left)
    const to = returnSide ?? (vertical ? dy >= 0 ? Position.Top : Position.Bottom : dx >= 0 ? Position.Left : Position.Right)
    const phase = edge.data.flowing ? 'running' : side && edge.data.phase === 'running' ? 'idle' : edge.data.phase
    edge.sourceHandle = registerPort(source, 'source', from, phase)
    edge.targetHandle = registerPort(target, 'target', to, phase)
  }
}

/** @param React Shared application runtime. @param ui Existing controls and preview primitives. @returns Automatic workflow canvas with local-only geometry and existing business actions. */
export function createAutomaticWorkflowCanvas(React: typeof import('react'), ui: typeof import('@deepseek-ai/dsh-client-ui-primitives')) {
  const { Button, Tag, StateDot, ZoomControls, AnimatedCollapse, Modal } = ui
  const ReferencePreview = createReferencePreview(React, ui), ImageGallery = createImageGallery(React, ui), SelectField = createSelectField(React, ui)
  const useLayout = createWorkflowCanvasLayout(React), StyleSidebar = createCanvasStyleSidebar(React, ui)
  const { useWallpaper, ImageNavigator, ImageStepCard, DecisionCard, UpcomingStepCard, StepHistory, TaskStatus, Dialogs: WallpaperDialogs } = createWallpaperCanvas(React, ui)
  const StageReasoning = createWallpaperStageReasoning(React, ui)
  const Execution = createWallpaperExecutionSession(React, ui)
  const NodeHeader = createWorkflowNodeHeader(React, ui)
  const SearchAgentCard = createSearchAgentCard(React, ui)
  const resource = (path: string) => { const safe = safeResourcePath(path); return safe ? new URL(safe.slice(1), document.baseURI).href : undefined }

  function ReferencesNode({ data }: { data: NodeData }) {
    const strip = React.useRef<HTMLDivElement>(null)
    const scroll = (direction: number) => { const element = strip.current; if (element) element.scrollBy({ left: direction * element.clientWidth, behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' }) }
    const { context, batch, t } = data, frozen = batch?.workflowSource
    const preparingOlderProfile = !!data.launch && data.launch.input.modelProfileId !== context.style.modelProfile?.id
    const counts = frozen ?? (preparingOlderProfile && data.dataset ? data.dataset.counts : { references: context.referencePage?.total ?? context.style.referenceIds.length, ...(context.referencePage?.counts ?? { positive: 0, negative: 0, undecided: 0 }) })
    const analysis = !preparingOlderProfile && (!frozen || frozen.analysisRunId === context.analysis?.runId) ? context.analysis : undefined
    const analysisRunId = frozen?.analysisRunId ?? analysis?.runId
    const importing = context.referenceTask && galleryTaskActive(context.referenceTask.status)
    const previews = !preparingOlderProfile && (!frozen || frozen.modelProfileId === context.style.modelProfile?.id && !context.style.modelProfile?.stale) ? context.referenceImages.slice(0, 4) : []
    const rolesKnown = preparingOlderProfile ? !!data.dataset : !!frozen || !!context.referencePage
    return <div className="vc-flow-node-body nodrag nopan nowheel">
      <div className="vc-flow-metrics"><strong>{preparingOlderProfile && !data.dataset ? '—' : counts.references}</strong><span>{t('datasetImagesUnit')}</span>{rolesKnown && <><span>{t('datasetPositiveLabel')} <b>{counts.positive}</b></span><span>{t('datasetNegativeLabel')} <b>{counts.negative}</b></span></>}</div>
      <p className="vc-flow-muted">{t(frozen || preparingOlderProfile ? 'workflowFrozenReferences' : 'workflowCurrentReferences')}{frozen ? ` · v${frozen.revision}` : preparingOlderProfile && data.dataset ? ` · v${data.dataset.profileRevision}` : ''}</p>
      {!!previews.length && <><div className="vc-flow-reference-controls"><Button size="sm" variant="ghost" aria-label={t('imagePrevious')} onClick={() => scroll(-1)}><ui.IconChevronLeftOutlineRegular size={14} /></Button><Button size="sm" variant="ghost" onClick={context.onReferences}>{t('workflowViewAllReferences').replace('{count}', String(counts.references))}</Button><Button size="sm" variant="ghost" aria-label={t('imageNext')} onClick={() => scroll(1)}><ui.IconChevronRightOutlineRegular size={14} /></Button></div><div ref={strip} className="vc-flow-reference-previews" tabIndex={0} role="group" aria-label={t('workflowCurrentReferences')} onKeyDown={event => { if (event.target === event.currentTarget && (event.key === 'ArrowLeft' || event.key === 'ArrowRight')) { event.preventDefault(); event.stopPropagation(); scroll(event.key === 'ArrowLeft' ? -1 : 1) } }}>{previews.map(image => { const path = resource(image.previewPath); return path ? <ReferencePreview key={image.imageVersionId} src={path} href={path} alt={image.name} width={image.width} height={image.height} refreshKey={data.refreshKey} t={t} /> : null })}</div></>}
      {analysis ? <div className="vc-flow-progress"><StateDot state={analysisActive(analysis.status) ? 'ongoing' : analysis.status === 'completed' ? 'done' : 'warning'} /><span>{t(analysis.status)}</span><small>{analysis.observed} / {analysis.total}</small></div> : <p className="vc-flow-muted">{t(importing ? 'workflowImporting' : frozen ? 'workflowSnapshot' : 'workflowWaitingAnalysis')}</p>}
      <div className="vc-flow-node-actions"><Button size="sm" variant="outline" onClick={context.onReferences}>{t(frozen ? 'workflowCurrentReferences' : 'workflowImport')}</Button>
        {analysisRunId && <Button size="sm" variant="ghost" onClick={() => context.onAnalysis(analysisRunId)}>{t('workflowAnalysisDetails')}</Button>}
        <Button size="sm" variant="outline" disabled={context.busy || !!importing || !!context.analysis && analysisActive(context.analysis.status)} onClick={context.onAnalyze}>{t(frozen ? 'workflowAnalyzeAgain' : 'workflowAnalyze')}</Button>
      </div>
    </div>
  }

  function DatasetNode({ data }: { data: NodeData }) {
    const { dataset, context, batch, datasets, t } = data
    const frozen = batch?.workflowSource
    const current = !batch && (!data.launch || data.launch.input.modelProfileId === context.style.modelProfile?.id) && (!frozen || frozen.modelProfileId === context.style.modelProfile?.id && frozen.analysisRunId === context.analysis?.runId && !context.style.modelProfile?.stale)
    const analyzing = current && !!context.analysis && analysisActive(context.analysis.status)
    const generating = !!dataset && datasetActive(dataset.status) || current && datasets.submissions.some(item => item.styleId === context.style.styleId)
    return <div className="vc-flow-node-body nodrag nopan nowheel">
      {datasets.error && <div className="vc-notice" role="alert">{t('datasetLoadError')}<Button size="sm" variant="ghost" onClick={context.onRefreshDatasets}>{t('retry')}</Button></div>}
      {!dataset && frozen && <div className="vc-flow-node-badges"><Tag>v{frozen.revision}</Tag><span className="vc-flow-muted">{t('workflowSnapshot')}</span></div>}
      {dataset && !analyzing ? <><div className="vc-flow-node-badges"><Tag>v{dataset.profileRevision}</Tag><Tag tone={dataset.sampleScope === 'all' ? 'info' : 'neutral'}>{t(dataset.sampleScope === 'all' ? 'datasetStylePackage' : 'datasetObservationPackage')}</Tag><Tag tone={dataset.status === 'completed' ? 'success' : 'neutral'}>{t(dataset.status)}</Tag></div>
        <div className="vc-flow-metrics"><strong>{dataset.counts.references}</strong><span>{t('datasetImagesUnit')}</span></div>
        <div className="vc-flow-facts"><span>{t('datasetPositiveLabel')} <b>{dataset.counts.positive}</b></span><span>{t('datasetNegativeLabel')} <b>{dataset.counts.negative}</b></span><span>{t('datasetMatchingRules')} <b>{dataset.counts.rules} / {dataset.counts.candidates}</b></span></div>
      </> : <p className="vc-flow-muted" role="status">{t(generating ? 'workflowGeneratingDataset' : analyzing ? 'workflowWaitingDatasetInput' : frozen ? 'workflowDatasetUnavailable' : 'workflowWaitingDataset')}</p>}
      {generating && <div className="vc-flow-progress"><StateDot state="ongoing" /><span>{t('workflowGeneratingDataset')}</span></div>}
      <div className="vc-flow-node-actions">
        {current && dataset && !batch && context.canSearch && <Button size="sm" variant="primary" disabled={generating || analyzing || context.busy} onClick={() => context.onSearch()}>{t('newTask')}</Button>}
        {dataset || !frozen ? <Button size="sm" variant="outline" onClick={() => context.onDatasets(dataset?.id)}>{t('workflowDatasetDetails')}</Button> : <Button size="sm" variant="outline" disabled={data.opening} onClick={data.open}>{t('taskRunInformation')}</Button>}
        {current && !dataset && context.style.modelProfile && <Button size="sm" variant="outline" disabled={generating || analyzing || context.busy || context.style.modelProfile.stale} onClick={context.onGenerateDataset}>{t('workflowCreateDataset')}</Button>}
        {current && <Button size="sm" variant="ghost" disabled={generating || analyzing || context.busy} onClick={context.onOrganize}>{t('workflowOrganizeAgain')}</Button>}

      </div>
    </div>
  }

  function ResultsNode({ data }: { data: NodeData }) {
    const { batch, t } = data
    const [page, setPage] = React.useState({ runId: batch?.runId, index: 0 })
    if (!batch) return <PreparationNode data={data} />
    const count = Math.max(1, Math.min(4, data.pageSize || 4)), index = page.runId === batch.runId ? Math.min(page.index, Math.max(0, Math.ceil(batch.images.length / count) - 1)) : 0
    const visible = batch.images.slice(index * count, (index + 1) * count)
    const next = async () => {
      const nextIndex = index + 1
      if (nextIndex * count >= batch.images.length) await data.moreImages()
      setPage({ runId: batch.runId, index: nextIndex })
    }
    return <div className="vc-flow-node-body vc-flow-results-body nodrag nopan nowheel">
      <div className="vc-flow-result-heading"><div className="vc-flow-node-badges"><Tag tone="info">{t(batch.kind === 'crop' ? 'cropKind' : 'searchKind')}</Tag><Tag tone={batch.status === 'failed' ? 'danger' : batch.status === 'completed' ? 'success' : batch.status === 'cancelling' ? 'warning' : 'neutral'}>{t(batch.status)}</Tag></div><time dateTime={batch.createdAt}>{new Date(batch.createdAt).toLocaleString()}</time></div>
      {batch.taskBrief && <p className="vc-flow-task-brief">{batch.taskBrief}</p>}<SearchProgress batch={batch} t={t} />
      <div className="vc-flow-metrics"><strong>{batch.matched}</strong>{batch.targetCount && <span>/ {batch.targetCount}</span>}<span>{t(batch.previewOnly ? 'taskPreviewMatched' : 'workflowMatchedResult')}</span></div>
      {batch.status === 'completed' && batch.targetCount && batch.matched < batch.targetCount && <Tag tone="warning">{t('workflowTargetUnmet')}</Tag>}
      {(batch.errorCode || batch.postProcessingError && !batch.wallpaper) && <div className="vc-notice" role="alert">{t(batch.postProcessingError ? 'workflowHandoffFailed' : 'wallpaperTechnicalFailure')} <code>{batch.postProcessingError ?? batch.errorCode}</code></div>}
      {batch.status === 'completed' && !batch.wallpaperRequested && !batch.wallpaper && batch.kind === 'search' && <p className="vc-flow-muted">{t('workflowPreviewOnly')}</p>}
      {batch.wallpaperRequested && activeTask(batch.status) && <p className="vc-flow-muted">{t('workflowAfterSearch')}</p>}
      {!batch.workflowSource && <p className="vc-flow-muted">{t('workflowHistoricalLink')}</p>}
      {batch.unavailable ? <p className="vc-flow-empty">{t('taskBatchUnavailable')}</p> : !visible.length ? <p className="vc-flow-empty">{t('taskBatchNoMatches')}</p> : <div className="vc-flow-result-grid">{visible.map(image => {
        const path = resource(image.previewPath)
        return <figure className="vc-flow-result-image" key={image.imageVersionId}>{path && <ReferencePreview src={resource(image.thumbnailPath ?? '') ?? path} href={path} alt={image.name} width={image.width} height={image.height} refreshKey={data.refreshKey} t={t} onPreview={() => data.preview(image.imageVersionId)} />}
          <figcaption><small>{image.width} × {image.height}</small></figcaption>
        </figure>
      })}</div>}
      {!batch.unavailable && (index > 0 || (index + 1) * count < batch.images.length || batch.nextImagePageToken) && <div className="vc-flow-image-pager"><Button size="sm" variant="outline" disabled={!index || data.loading} onClick={() => setPage({ runId: batch.runId, index: index - 1 })}>{t('workflowPreviousImages')}</Button><small>{index * count + 1}–{Math.min((index + 1) * count, batch.images.length)} / {batch.matched}</small><Button size="sm" variant="outline" disabled={data.loading || (index + 1) * count >= batch.images.length && !batch.nextImagePageToken} onClick={() => { void next() }}>{t('workflowNextImages')}</Button></div>}
      <div className="vc-flow-node-actions">{batch.continuation?.allowed && batch.launchId && <Button size="sm" variant="primary" disabled={data.opening} onClick={data.resume}>{t('resume')}</Button>}{batch.kind === 'search' && data.wallpaper.enabled && <Button size="sm" variant="primary" disabled={data.wallpaper.busy || batch.status !== 'completed' || !batch.matched} onClick={data.settings}>{t('wallpaperStartBatch')}</Button>}<Button size="sm" variant="outline" disabled={data.opening} onClick={data.open}>{data.opening && <StateDot state="ongoing" />}{t('taskRunInformation')}</Button>
        <ui.Tooltip portal label={t('workflowDeleteScope')}><Button size="sm" variant="ghost" className="vc-search-batch-delete" disabled={data.deleting} onClick={data.remove}><ui.IconTrashOutlineRegular size={14} />{t('workflowDeleteBatch')}</Button></ui.Tooltip>
      </div>
    </div>
  }

  function PreparationNode({ data }: { data: NodeData }) {
    const { launch, t, context } = data
    if (!launch) return null
    const failure = ['failed', 'rejected', 'unknown'].includes(launch.status), sessionId = preparedSession(launch)
    const stage = { preparing: 'searchLaunchBadgePreparing', 'creating-session': 'searchLaunchBadgePreparing', 'preparing-dataset': 'workflowGeneratingDataset', attaching: 'workflowAttaching', submitting: 'workflowSubmitting', accepted: launch.runIds?.length ? 'workflowReadingRun' : 'workflowConversationPreparation', stopped: 'searchLaunchBadgeStopped', unknown: 'searchLaunchBadgeUnknown', rejected: 'failed' } as const
    return <div className="vc-flow-node-body nodrag nopan nowheel">
      <div className="vc-flow-node-badges"><Tag tone={failure ? 'warning' : 'info'}>{t(stage[launch.stage])}</Tag><span className="vc-flow-muted">{t('targetCountLabel')} {launch.input.targetCount}</span></div>
      <p className="vc-flow-task-brief">{launch.input.taskBrief}</p>
      {launch.errorCode && <div className="vc-notice" role="alert">{t('searchLaunchTaskAttention')} <code>{launch.errorCode}</code></div>}
      {sessionId && !failure && launch.status !== 'stopped' && context.renderFactorySlot && <StageReasoning key={launch.id} activity={{ requestId: launch.id, source: { kind: 'conversation', request: { kind: 'native-session', sessionId, requestId: launch.id } } }} liveConversation={context.liveConversation} renderFactorySlot={context.renderFactorySlot} t={t} />}
      <div className="vc-flow-node-actions">{sessionId && <Button size="sm" variant="outline" onClick={() => { context.launches.openSession(sessionId) }}>{t('workflowOpenSearchSession')}</Button>}{failure && <Button size="sm" variant="outline" onClick={() => { void context.launches.refresh() }}>{t('refresh')}</Button>}{['failed', 'unknown'].includes(launch.status) && <Button size="sm" variant="outline" disabled={launch.stopping} onClick={() => { void context.launches.start(launch.input) }}>{t('retry')}</Button>}{stoppableLaunch(launch) && <Button size="sm" variant="ghost" disabled={launch.stopping} onClick={() => { void context.launches.stop(launch.id) }}>{t(launch.stopping ? 'searchLaunchBadgeStopping' : 'searchLaunchStop')}</Button>}<Button size="sm" variant="ghost" className="vc-search-batch-delete" disabled={data.deleting} onClick={data.remove}><ui.IconTrashOutlineRegular size={14} />{t('workflowDeleteBatch')}</Button></div>
    </div>
  }

  function SearchProgress({ batch, t }: { batch: SearchBatch; t: WorkbenchText }) {
    const label = workflowSearchStage(batch), progress = batch.progress
    if (!progress || batch.kind !== 'search') return null
    return <div className="vc-flow-search-progress" role="status">{label && <Tag tone="info">{t(label)}</Tag>}<div className="vc-flow-facts"><span>{t('taskCandidates')} {progress.counts.candidates ?? 0}</span><span>{t('taskScreeningReviewed')} {progress.counts.screeningReviewed ?? 0}</span><span>{t('taskDeepReviewed')} {progress.counts.deepReviewed ?? 0}</span></div></div>
  }

  function BatchResults({ data }: { data: NodeData }) {
    const { batch, t } = data
    if (!batch) return <ResultsNode data={data} />
    return <div className="vc-flow-node-body nodrag nopan nowheel"><div className="vc-flow-metrics"><strong>{batch.matched}</strong><span>/ {batch.targetCount ?? batch.matched}</span><Tag tone={batch.status === 'cancelling' ? 'warning' : data.phase === 'completed' ? 'success' : 'neutral'}>{t(batch.status === 'cancelling' ? 'cancelling' : batch.previewOnly ? 'taskPreviewMatched' : 'workflowMatchedResult')}</Tag></div><p className="vc-planning-image-subject">{batch.taskBrief}</p><SearchProgress batch={batch} t={t} />{data.phase === 'running' && batch.sessionId && !batch.agents && data.context.renderFactorySlot && <StageReasoning key={batch.runId} activity={{ requestId: batch.runId, source: { kind: 'conversation', request: { kind: 'native-session', sessionId: batch.sessionId, requestId: batch.runId } } }} liveConversation={data.context.liveConversation} renderFactorySlot={data.context.renderFactorySlot} t={t} />}<div className="vc-flow-node-actions"><Button size="sm" variant="outline" disabled={data.opening} onClick={data.open}>{t('taskRunInformation')}</Button>{batch.status === 'completed' && batch.matched > 0 && !batch.wallpaper && data.wallpaper.enabled && <Button size="sm" variant="outline" onClick={data.settings}>{t('wallpaperStartBatch')}</Button>}</div></div>
  }

  function DownstreamSummary({ data }: { data: NodeData }) {
    const { batch, t, kind } = data, detail = data.focused ? data.wallpaper.value : null
    const sessions = data.focused ? wallpaperExecutionSessions(data.wallpaper, data.batch?.sessionId) : undefined
    const summary = detail ? { ...batch?.wallpaper, ...(detail.expansionTest ? { stopAfter: 'expansion-preview' as const, previewReady: detail.previewReady ?? 0 } : {}), status: detail.status, total: detail.total, planned: detail.counts.planned ?? 0, rendered: detail.counts.rendered ?? 0, reviewed: detail.counts.reviewed ?? 0, passed: detail.counts.passed ?? 0, counts: detail.counts, attention: (detail.counts['needs-review'] ?? 0) + (detail.counts['technical-failed'] ?? 0) + (detail.counts.rejected ?? 0), budgetStopped: detail.state.budgetStopped, errorCode: detail.errorCode } : batch?.wallpaper
    const done = summary ? data.processing ? summary.stopAfter === 'expansion-preview' ? summary.previewReady ?? 0 : summary.rendered : data.finals ? summary.passed : kind === 'downloading' ? summary.counts?.downloaded ?? 0 : summary.reviewed : 0
    const ownsHandoff = kind === 'downloading' && !!batch?.postProcessingError
    const reason = !data.context.wallpaper ? 'wallpaperMissingCapability' : batch?.postProcessingError ? ownsHandoff ? 'workflowHandoffFailed' : 'workflowStepBlocked' : batch?.status === 'cancelled' ? 'workflowSearchCancelled' : batch?.outcome === 'budget-exhausted' ? 'taskBudgetExhausted' : !batch?.matched ? 'workflowNoQualified' : 'workflowAwaitingWallpaper'
    return <div className="vc-flow-node-body nodrag nopan nowheel">
      {summary ? <><div className="vc-flow-metrics"><strong>{done}</strong><span>/ {summary.total}</span><Tag tone={data.phase === 'failed' ? 'danger' : data.phase === 'attention' ? 'warning' : 'neutral'}>{t(summary?.budgetStopped && done < summary.total ? 'workflowPhaseBlocked' : kind === 'downloading' && data.phase === 'attention' ? 'workflowDownloadPartial' : workflowPhaseKeys[data.phase])}</Tag></div>{kind === 'downloading' ? <div className="vc-flow-facts"><span>{t('workflowDownloadSaved')} {done}</span><span>{t('workflowDownloadRestricted')} {summary.counts?.downloadingRestricted ?? 0}</span><span>{t('workflowDownloadFailed')} {Math.max(0, (summary.counts?.downloadingFailed ?? 0) - (summary.counts?.downloadingRestricted ?? 0))}</span><span>{t('workflowDownloadPending')} {Math.max(0, summary.total - done - (summary.counts?.downloadingFailed ?? 0))}</span>{!!summary.counts?.downloadingReplaced && <span>{t('workflowDownloadReplaced')} {summary.counts.downloadingReplaced}</span>}</div> : <div className="vc-flow-facts"><span>{t(summary.stopAfter === 'expansion-preview' ? 'expansionTestResult' : 'wallpaperFinalCount')} {summary.stopAfter === 'expansion-preview' ? summary.previewReady ?? 0 : summary.passed}</span><span>{t('wallpaperAttention')} {summary.attention}</span></div>}{summary.budgetStopped && <p className="vc-notice">{t('wallpaperBudget')}</p>}{summary.errorCode && <p className="vc-notice" role="alert"><code>{summary.errorCode}</code></p>}<Button size="sm" variant="outline" onClick={data.focus}>{t('wallpaperOpenImageFlow')}</Button></> : <><p className={ownsHandoff ? 'vc-notice' : 'vc-flow-muted'} role={ownsHandoff ? 'alert' : undefined}>{t(reason)}</p>{ownsHandoff && <code>{batch?.postProcessingError}</code>}{kind === 'downloading' && batch?.status === 'completed' && batch.matched > 0 && data.wallpaper.enabled && <Button size="sm" variant="outline" onClick={data.settings}>{t('wallpaperStartBatch')}</Button>}</>}
      {data.processing && (sessions?.crop || sessions?.expansion) && <div className="vc-flow-node-actions">
        {sessions.crop && <Button size="sm" variant="outline" onClick={() => data.openExecution('crop')}>{t('preparationPreviewCropProcess')}</Button>}
        {sessions.expansion && <Button size="sm" variant="outline" onClick={() => data.openExecution('expansion')}>{t('preparationPreviewExpansionProcess')}</Button>}
      </div>}
    </div>
  }

  function WorkflowPorts({ id, ports }: { id: string; ports: NonNullable<NodeData['ports']> }) {
    const update = useUpdateNodeInternals(), geometry = ports.map(port => port.id + ':' + port.side).join('|')
    React.useLayoutEffect(() => { update(id) }, [id, geometry, update])
    return <>{ports.map(port => <Handle key={port.id} id={port.id} type={port.type} position={port.side} isConnectable={false} data-phase={port.phase} />)}</>
  }

  function WorkflowNode({ data, selected }: NodeProps<FlowNode>) {
    const titles = { decision: 'wallpaperDecision', references: 'workflowReferences', dataset: 'workflowDataset', results: 'workflowResults', downloading: 'wallpaperDownloading', planning: 'wallpaperPlanning', rendering: 'wallpaperRendering', reviewing: 'wallpaperReviewing' } as const
    const contentId = React.useId()
    const identity = data.searchStage ? `${data.laneId}:search-${data.searchStage}${data.searchBranchSuffix ?? ''}` : data.image ? fixedImageWorkflowNodeId(data.laneId, data.image.stage) : `${data.laneId}:${data.kind}`, [entering, setEntering] = React.useState(() => !data.appearances.has(identity))
    React.useEffect(() => { data.appearances.add(identity) }, [data.appearances, identity])
    const reasoning = data.image && !data.collapsed && data.phase === 'running' && data.image.stage !== 'original' && data.image.stage !== 'geometry' && data.context.renderFactorySlot
      ? <StageReasoning key={`${data.wallpaper.value?.runId}:${data.image.id}`} activity={data.modelActivity} liveConversation={data.context.liveConversation} renderFactorySlot={data.context.renderFactorySlot} t={data.t} onOpenWorker={data.openWorker} /> : undefined
    const sessions = data.focused ? wallpaperExecutionSessions(data.wallpaper) : undefined
    const executionRole = data.kind === 'planning' && (!data.image || data.image.stage === 'planning') && sessions?.crop ? 'crop'
      : data.kind === 'rendering' && (!data.image || data.image.stage === 'rendering') && sessions?.expansion ? 'expansion' : undefined
    const subtitleBase = data.image ? data.image.previousReview ? data.t('wallpaperPreviousReview') + ' · ' + data.wallpaper.attempt?.revision : data.image.upcoming ? data.t('wallpaperNextStep') : data.t(workflowPhaseKeys[data.phase]) : data.label
    const subtitle = data.attemptBadge ? `${subtitleBase} · ${data.attemptBadge}` : subtitleBase
    return <article className="vc-flow-node" data-entering={entering || undefined} data-kind={data.kind} data-image-stage={data.image?.stage} data-search-branch={data.searchStage && data.searchTaskId && !data.stacked ? 'true' : undefined} data-selected={selected || undefined} data-phase={data.phase} data-upcoming={data.image?.upcoming || data.upcoming || undefined} data-image-id={data.image?.id} data-current-image={data.image && data.image.index === data.wallpaper.offset || undefined} data-search-batch={data.kind === 'results' ? data.batch?.runId : undefined} data-collapsed={data.collapsed} style={{ '--vc-node-body-height': data.size.height ? `${Math.max(90, data.size.height - (data.image ? 64 : 90))}px` : undefined } as import('react').CSSProperties} onAnimationEnd={event => { if (event.target === event.currentTarget && event.animationName === 'vc-workflow-enter') setEntering(false) }}>
      <NodeResizer isVisible={selected} minWidth={data.kind === 'results' ? 360 : 280} maxWidth={1200} minHeight={data.collapsed ? data.image ? 64 : 62 : 180} maxHeight={data.collapsed ? data.image ? 64 : 62 : 1200} handleClassName="vc-node-resize-handle" lineClassName="vc-node-resize-line" onResizeStart={data.beginResize} onResize={(_event, value) => data.resize(value)} onResizeEnd={data.endResize} />
      <WorkflowPorts id={identity} ports={data.ports ?? []} />
      <NodeHeader phase={data.phase} title={data.searchStage ? data.t(searchCanvasTitles[data.searchStage]) : data.image ? data.t(imageWorkflowPresentationStages.find(step => step.stage === data.image!.stage)!.title) : data.t(data.processing ? 'wallpaperProcessingGroup' : data.finals ? 'wallpaperFinalResults' : titles[data.kind])} subtitle={subtitle} ordinal={data.searchOrdinal ?? (data.image ? (data.image.ordinal ?? imageWorkflowPresentationStages.findIndex(step => step.stage === data.image!.stage) + 1) : ['references', 'dataset', 'results', 'downloading', 'planning', 'rendering', 'reviewing'].indexOf(data.kind) + 1)} collapsed={data.collapsed} onToggle={data.collapse} onReset={data.resetSize} contentId={contentId} t={data.t} />
      <AnimatedCollapse id={contentId} open={!data.collapsed} className="vc-flow-collapse-region">
        {!data.image && !data.searchStage && <div className="vc-flow-status-strip" data-phase={data.phase}><span>{data.t(data.upcoming ? 'wallpaperNextStep' : data.batch?.status === 'cancelling' ? 'cancelling' : data.kind === 'results' && !data.batch && data.launch?.status === 'accepted' ? data.launch.runIds?.length ? 'workflowReadingRun' : 'workflowConversationPreparation' : data.kind === 'downloading' && data.phase === 'attention' ? 'workflowDownloadPartial' : workflowPhaseKeys[data.phase])}</span><small>{data.kind === 'references' && data.batch?.workflowSource ? `${data.batch.workflowSource.references} ${data.t('datasetImagesUnit')} · v${data.batch.workflowSource.revision}` : data.kind === 'dataset' && data.dataset ? `v${data.dataset.profileRevision}` : ''}</small></div>}
        {data.searchStage && data.batch?.agents ? <SearchAgentCard state={data.batch.agents} stage={data.searchStage} taskId={data.searchTaskId} t={data.t} onWorker={data.openWorker} liveConversation={data.context.liveConversation} renderFactorySlot={data.context.renderFactorySlot} /> : data.image ? data.kind === 'decision' ? <DecisionCard control={data.wallpaper} t={data.t} reasoning={reasoning} /> : data.image.upcoming ? <UpcomingStepCard control={data.wallpaper} stage={data.image.stage} t={data.t} waitingLabel={data.image.stage === 'final' ? data.t('wallpaperAwaitingApproval') : undefined} /> : <ImageStepCard stage={data.image.stage} kind={data.kind as WallpaperStep} control={data.wallpaper} t={data.t} reasoning={reasoning} {...(executionRole ? { onExecution: () => data.openExecution(executionRole) } : {})} /> : data.kind === 'references' ? <ReferencesNode data={data} /> : data.kind === 'dataset' ? <DatasetNode data={data} /> : data.kind === 'results' ? <BatchResults data={data} /> : <DownstreamSummary data={data} />}
      </AnimatedCollapse>
    </article>
  }

  const WorkflowStackedNode = createWorkflowStackedNode<NodeData>(React, ui, WorkflowNode)
  const nodeTypes = { workflow: WorkflowNode, workflowStacked: WorkflowStackedNode }, edgeTypes = { workflow: createWorkflowEdge(React) }
  function Navigation({ t, fit, focus, navigate, focusLabel, arrange }: { t: WorkbenchText; fit(): void; focus(): void; navigate(): void; focusLabel?: string; arrange?(): void }) {
    const { zoom } = useViewport(), flow = useReactFlow<FlowNode, WorkflowEdge>()
    return <Panel position="bottom-left" className="vc-workflow-navigation"><ZoomControls visible zoom={zoom} labels={{ controls: t('workflowZoom'), menu: t('workflowZoomMenu'), out: t('workflowZoomOut'), into: t('workflowZoomIn'), value: percent => t('workflowZoomValue').replace('{percent}', String(percent)) }} fit={{ label: t('workflowFit'), selected: false, onSelect: fit }} onZoom={value => { navigate(); void flow.zoomTo(value) }} onActiveChange={() => {}} /><Button className="vc-flow-focus" size="sm" variant="outline" onClick={focus}>{focusLabel ?? t('workflowFocusBatch')}</Button>{arrange && <Button size="sm" variant="outline" onClick={arrange}>{t('workflowArrange')}</Button>}</Panel>
  }

  type ImageFlowNavigation = { focus(stage: ImageWorkflowStage): void; fit(): void }
  function ImageFlow({ base, inspected, selected, onSelect: setSelected, navigationRef }: { base: NodeData; inspected: ImageWorkflowStage | undefined; selected: string; onSelect(id: string): void; navigationRef: import('react').Ref<ImageFlowNavigation> }) {
    const control = base.wallpaper, t = base.t, imageId = control.item?.imageVersionId ?? control.itemIndex?.[control.offset]?.imageVersionId ?? String(control.offset)
    const layout = useLayout(`${base.context.style.styleId}:fixed-image-flow:${control.sourceId}:progressive-v2`)
    const [instance, setInstance] = React.useState<ReactFlowInstance<FlowNode, WorkflowEdge> | null>(null), [interacting, setInteracting] = React.useState(false)
    const [menu, setMenu] = React.useState<{ x: number; y: number; kind: WallpaperStep } | null>(null)
    const { collapsed, setCollapsed } = layout
    const cameraEpoch = React.useRef(0), motionEpoch = React.useRef(performance.now())
    const navigated = React.useRef(!!layout.initialViewport), steps = imageWorkflowGroups(imageWorkflowWindow(control.item, control.attempt, inspected, control.value?.expansionTest ? 'expansion-preview' : base.batch?.wallpaper?.stopAfter))
    const navigate = () => { navigated.current = true; cameraEpoch.current++ }
    const plannedConnections = imageWorkflowConnections(steps.map(step => step.stage), control.item, control.attempt)
    const automatic = computeStaggeredDagLayout(
      steps.map((step, slot) => { const id = fixedImageWorkflowNodeId(base.laneId, step.stage); return { id, width: layout.measuredDimensions(id)?.width ?? layout.sizes[id]?.width ?? imageWorkflowCardWidth, group: step.group, column: slot } }),
      plannedConnections.map(({ source, target }) => ({ source: fixedImageWorkflowNodeId(base.laneId, source), target: fixedImageWorkflowNodeId(base.laneId, target) })),
      { colSpacing: 100, groupSpacing: 136 },
    )
    const attemptIndex = control.attempt && control.item ? control.item.attempts.findIndex(item => item.revision === control.attempt!.revision) : -1
    const attemptTotal = control.item?.attempts.length ?? 0
    const nodes: FlowNode[] = steps.map(({ kind, stage, heading }, index) => {
      const nodeControl = control
      const modelActivity = control.value && control.item ? wallpaperStageModelActivity(control.value, control.item, stage, control.attempt) : undefined
      const upcoming = !modelActivity && stage !== 'decision' && !imageWorkflowStageReached(stage, control.item, control.attempt)
      const id = fixedImageWorkflowNodeId(base.laneId, stage), position = layout.position(id, kind === 'decision' ? 'planning' : kind, base.laneId, automatic[id], index)
      const observedPhase = modelActivity ? 'running' : control.value && control.item ? imageWorkflowStagePhase(stage, control.item, wallpaperImageWorkStatus(control.value, control.item.imageVersionId), nodeControl.attempt) : 'queued'
      const phase = stage === 'final' && observedPhase === 'completed' && (control.item?.status !== 'passed' || !control.attempt?.outputId || control.attempt !== control.item.attempts.at(-1)) ? 'blocked' : observedPhase
      const size = layout.sizes[id] ?? { width: imageWorkflowCardWidth }, measured = layout.measuredDimensions(id)
      const attemptBadge = attemptTotal > 1 && attemptIndex >= 0 && stage === 'rendering' ? t('workflowAttemptVersion').replace('{index}', String(attemptIndex + 1)).replace('{total}', String(attemptTotal)) : undefined
      return { id, type: 'workflow', position, ...(measured ? { measured } : {}), selected: selected === id, style: { width: size.width }, dragHandle: '.vc-flow-node-titlebar', data: {
        ...base, wallpaper: nodeControl, kind, groupHeading: heading && t(heading), attemptBadge, image: { id: imageId, index: control.offset, stage, ordinal: index + 1, upcoming, previousReview: false }, modelActivity, processing: false, finals: false, phase, size, collapsed: collapsed[id] ?? false, receiving: phase === 'running', hasInput: index > 0, hasOutput: index < steps.length - 1,
        collapse: () => setCollapsed(value => ({ ...value, [id]: !value[id] })), focus: () => control.setDetails(stage === 'detail' ? stage : kind),
        resize: size => layout.resize(id, size, collapsed[id]), resetSize: () => layout.resetSize(id), beginResize: () => { navigate(); setInteracting(true) }, endResize: () => { setInteracting(false); layout.save(instance?.getViewport()) },
      } }
    })
    const imageNodeIds = nodes.map(node => node.id).join('|')
    React.useEffect(() => { if (!interacting && nodes.every(node => layout.measuredDimensions(node.id))) layout.reconcile(instance?.getViewport(), nodes.map(node => node.id), automatic) }, [imageNodeIds, layout.geometryRevision, interacting])
    const edges = plannedConnections.map(({ source, target }) => {
      const from = fixedImageWorkflowNodeId(base.laneId, source), to = fixedImageWorkflowNodeId(base.laneId, target)
      const destination = nodes.find(node => node.id === to)!.data
      return connection(`${from}:${to}`, from, to, destination.image?.upcoming ? 'queued' : destination.phase)
    })
    const rework = imageWorkflowRework(control.item, control.value && control.item ? wallpaperImageWorkStatus(control.value, control.item.imageVersionId) : 'created', control.attempt)
    const reviewNode = nodes.find(node => node.data.image?.stage === 'reviewing'), productionNode = nodes.find(node => node.data.image?.stage === 'rendering')
    if (control.attempt && rework && reviewNode && productionNode) edges.push(workflowReworkEdge(`${base.laneId}:rework`, { source: reviewNode, target: productionNode, nodes }, rework, control.attempt.revision, t))
    connectPorts(nodes, edges, motionEpoch.current)
    const fit = () => { navigate(); void instance?.fitView({ padding: 0.12, maxZoom: 1 }) }
    React.useImperativeHandle(navigationRef, () => ({ fit, focus(stage) { const id = fixedImageWorkflowNodeId(base.laneId, stage); navigate(); setSelected(id); void instance?.fitView({ nodes: [{ id }], padding: 0.12, maxZoom: 1, duration: 220 }) } }))
    const focus = () => {
      const target = workflowFocusStep(nodes.map(({ id, data }) => ({ id, phase: data.phase, upcoming: data.image?.upcoming, hasModelActivity: !!data.modelActivity })))
      if (!target) return
      navigate()
      setSelected(target.id)
      void instance?.fitView({ nodes: [target], padding: 0.12, maxZoom: 1, duration: 220 })
    }
    React.useEffect(() => {
      if (!instance || navigated.current || !nodes.length || !nodes.every(node => layout.measuredDimensions(node.id))) return
      let second = 0, cancelled = false
      const first = requestAnimationFrame(() => { second = requestAnimationFrame(() => {
        if (navigated.current) return
        navigated.current = true
        const epoch = cameraEpoch.current
        void instance.fitView({ nodes, padding: 0.12, maxZoom: 1 }).then(() => {
          if (cancelled || cameraEpoch.current !== epoch) return
          const at = instance.getViewport(), top = Math.min(...nodes.map(node => node.position.y))
          void instance.setViewport({ ...at, y: 88 - top * at.zoom })
        })
      }) })
      return () => { cancelled = true; cancelAnimationFrame(first); cancelAnimationFrame(second) }
    }, [instance, layout.geometryRevision])
    React.useEffect(() => setMenu(null), [imageId])
    return <div className="vc-single-image-scope"><ReactFlow<FlowNode, WorkflowEdge> className="vc-single-image-canvas" nodes={nodes} edges={edges} nodeTypes={nodeTypes} edgeTypes={edgeTypes} onInit={setInstance} {...(layout.initialViewport ? { defaultViewport: layout.initialViewport } : {})} proOptions={{ hideAttribution: true }} onlyRenderVisibleElements minZoom={0.15} maxZoom={2} nodesConnectable={false} edgesReconnectable={false} deleteKeyCode={null} zoomOnDoubleClick={false} panOnDrag={[0, 1]} panActivationKeyCode="Space"
      onNodesChange={changes => { for (const change of changes) { if (change.type === 'position' && change.position) layout.move(change.id, change.position); if (change.type === 'dimensions' && change.dimensions) layout.measure(change.id, change.dimensions) } }}
      onNodeClick={(_event, node) => setSelected(node.id)} onNodeDoubleClick={(_event, node) => { navigate(); void instance?.fitView({ nodes: [{ id: node.id }], padding: 0.2, maxZoom: 1 }) }}
      onNodeContextMenu={(event, node) => { event.preventDefault(); setSelected(node.id); if (node.data.image?.stage === 'detail' || node.data.kind === 'decision') { control.setDetails(node.data.image?.stage === 'detail' ? 'detail' : 'decision'); return }; setMenu({ x: event.clientX, y: event.clientY, kind: node.data.kind as WallpaperStep }) }} onPaneClick={() => { setSelected(''); setMenu(null) }}
      onNodeDragStart={() => { navigate(); setInteracting(true); setMenu(null) }} onNodeDragStop={() => { setInteracting(false); layout.reconcile(instance?.getViewport(), nodes.map(node => node.id)) }}
      onMoveStart={event => { setInteracting(true); if (event) navigate() }} onMoveEnd={(event, at) => { setInteracting(false); if (event || navigated.current) layout.save(at) }}
      ariaLabelConfig={{ 'node.a11yDescription.default': t('workflowHelp'), 'edge.a11yDescription.default': t('workflowAutomatic'), 'minimap.ariaLabel': t('workflowMinimap') }}>
      <Background gap={24} size={1} /><Navigation t={t} fit={fit} focus={focus} focusLabel={t('wallpaperFitImage')} navigate={navigate} arrange={() => { navigate(); layout.place(automatic, true); requestAnimationFrame(fit) }} />
    </ReactFlow><ui.Menu listClassName="vc-menu" open={!!menu} anchor={null} portal autoFocus contextual anchorPoint={menu ?? undefined} items={[{ id: 'details', label: t('wallpaperStepDetails') }, { id: 'fit', label: t('wallpaperFitImage') }]} onClose={() => setMenu(null)} onSelect={id => { if (id === 'details' && menu) control.setDetails(menu.kind); else focus(); setMenu(null) }} /></div>
  }

  function Canvas({ styleId, pageSize = 0, t, workflow: context, useBatches, actions, onOpen, navigation, onNavigate, onLocation }: AutomaticWorkflowProps) {
    const state = useBatches(value => value), datasets = context.useDatasets(value => value), launches = context.useLaunches(value => value), layout = useLayout(styleId)
    const navigated = React.useRef(false), rows = React.useRef(new Map<string, number>()), motionEpoch = React.useRef(performance.now())
    const [instance, setInstance] = React.useState<ReactFlowInstance<FlowNode, WorkflowEdge> | null>(null), [interacting, setInteracting] = React.useState(false)
    const [preview, setPreview] = React.useState<{ batchId: string; imageId: string } | null>(null), [refreshKey, setRefreshKey] = React.useState(0)
    const [opening, setOpening] = React.useState(false), [openError, setOpenError] = React.useState(false), [notice, setNotice] = React.useState<{ id: number; success: boolean } | null>(null)
    const [focused, setFocused] = React.useState(navigation?.sourceRunId ?? ''), [selected, setSelected] = React.useState<Set<string>>(() => new Set())
    const imageNavigation = React.useRef<ImageFlowNavigation>(null), [imageSelected, setImageSelected] = React.useState('')
    const [imageHistory, setImageHistory] = React.useState<{ source: string; image: string; revision: number | undefined; stage: ImageWorkflowStage | undefined }>()
    const { collapsed, setCollapsed } = layout
    const [overview, setOverview] = React.useState(navigation?.sourceRunId === ''), [imageFlowSource, setImageFlowSource] = React.useState(navigation?.view === 'image' ? navigation.sourceRunId ?? '' : '')
    const [expandedStacks, setExpandedStacks] = React.useState<Set<string>>(() => new Set())
    const [stageBranchLimits, setStageBranchLimits] = React.useState<Record<string, number>>({})
    const [allExpanded, setAllExpanded] = React.useState(true)
    const taskBranchPriority = (status: string) => status === 'running' ? 0 : status === 'failed' ? 1 : status === 'paused' || status === 'interrupted' || status === 'queued' ? 2 : status === 'completed' ? 3 : 4
    const [contextMenu, setContextMenu] = React.useState<{ x: number; y: number; ids: string[]; origin: HTMLElement | null } | null>(null)
    const [pendingSettings, setPendingSettings] = React.useState(''), [styleOpen, setStyleOpen] = React.useState(false), [notes, setNotes] = React.useState(() => { try { return window.localStorage.getItem(`visual-curator:canvas-brief:${styleId}`) ?? '' } catch (error) { return '' } })
    const [notesSaved, setNotesSaved] = React.useState(true), styleToggle = React.useRef<HTMLButtonElement>(null)
    const alive = React.useRef(true), noticeId = React.useRef(0)
    const appearances = React.useRef(new Set<string>())
    const canvasRef = React.useRef<HTMLElement>(null), deletingRef = React.useRef(false), preparations = React.useRef(new Set<string>())
    const [deleteTargets, setDeleteTargets] = React.useState<Removal[] | null>(null), [deleting, setDeleting] = React.useState(false)
    const [deleteProgress, setDeleteProgress] = React.useState({ completed: 0, total: 0 }), [deleteErrors, setDeleteErrors] = React.useState<{ label: string; code: string }[]>([])
    React.useEffect(() => { alive.current = true; return () => { alive.current = false } }, [])
    React.useLayoutEffect(() => actions.watch(styleId), [actions, styleId])
    const launchProgress = launches.entries.map(entry => `${entry.id}:${entry.status}:${entry.runStatus ?? ''}:${entry.qualified}:${entry.runIds.join(',')}`).join('|')
    const observedLaunchProgress = React.useRef({ styleId, value: launchProgress })
    React.useEffect(() => {
      const previous = observedLaunchProgress.current
      observedLaunchProgress.current = { styleId, value: launchProgress }
      if (previous.styleId === styleId && previous.value !== launchProgress && launchProgress) actions.refresh()
    }, [styleId, launchProgress, actions])
    const page = state.styleId === styleId ? state.page : null
    const batches = page?.batches ?? []
    const activeBatch = preferredWorkflowBatch(batches, pendingSettings || focused || state.batchId)
    const activeLaunch = launches.entries.find(entry => entry.id === (pendingSettings || focused || state.batchId))
    const fallbackMainSessionId = activeLaunch ? preparedSession(activeLaunch) : activeBatch?.sessionId ?? batches[0]?.sessionId ?? launches.entries.map(preparedSession).find((id): id is string => !!id)
    const pane = Execution.usePane(fallbackMainSessionId ?? activeBatch?.runId ?? activeLaunch?.id ?? '')
    const [executionRequest, setExecutionRequest] = React.useState<{ runId: string; worker?: WallpaperWorkerSession } | null>(null)
    React.useEffect(() => {
      if (!executionRequest || activeBatch?.runId !== executionRequest.runId) return
      if (executionRequest.worker) pane.openWorker(executionRequest.worker)
      else pane.open('root')
      setExecutionRequest(null)
    }, [executionRequest, activeBatch?.runId, fallbackMainSessionId])
    const lastSelectedNavRef = React.useRef('')
    React.useLayoutEffect(() => {
      if (!navigation || navigation.view === 'results') return
      const sourceChanged = navigation.sourceRunId !== undefined && (navigation.sourceRunId !== focused || (navigation.sourceRunId === '') !== overview)
      if (navigation.sourceRunId !== undefined) { setFocused(navigation.sourceRunId); setOverview(navigation.sourceRunId === '') }
      setImageFlowSource(navigation.view === 'image' ? navigation.sourceRunId ?? activeBatch?.runId ?? '' : '')
      const isPendingLaunchId = !!navigation.sourceRunId && (
        launches.submission?.input.operationId === navigation.sourceRunId ||
        launches.entries.some(entry => entry.id === navigation.sourceRunId && !entry.runIds.includes(navigation.sourceRunId!))
      )
      const selectKey = navigation.sourceRunId !== undefined ? `${styleId}:${navigation.serial}:${navigation.sourceRunId}` : ''
      if (navigation.sourceRunId !== undefined && selectKey && lastSelectedNavRef.current !== selectKey && !isPendingLaunchId && state.styleId === styleId && state.batchId !== navigation.sourceRunId && (navigation.sourceRunId === '' || !batches.some(batch => batch.runId === navigation.sourceRunId))) {
        lastSelectedNavRef.current = selectKey
        actions.select(navigation.sourceRunId)
      }
      if (sourceChanged) navigated.current = false
    }, [navigation?.serial, navigation?.view, navigation?.sourceRunId, state.styleId, styleId, actions, activeBatch?.runId, launches.submission?.input.operationId, launches.entries])
    const preparingLaunch = launches.submission?.input.operationId ?? launches.entries.find(entry => entry.status === 'working')?.id
    React.useEffect(() => { if (preparingLaunch) { setFocused(preparingLaunch); setOverview(false); navigated.current = false } }, [preparingLaunch])
    const wallpaperInvoke: WallpaperInvoke | undefined = context.wallpaper ? async (operation, args, signal) => {
      const value = await context.wallpaper!(operation, args, signal)
      if (['wallpaper-start', 'wallpaper-control', 'wallpaper-continue', 'wallpaper-plan-update'].includes(operation)) {
        const receipt = z.object({ runId: z.string(), queued: z.literal(true).optional() }).safeParse(value)
        if (receipt.success && navigation) onNavigate?.({ ...navigation, runId: receipt.data.queued ? undefined : receipt.data.runId })
      }
      return value
    } : undefined
    const pinnedWallpaperRunId = !navigation?.sourceRunId || activeBatch?.runId === navigation.sourceRunId ? navigation?.runId : undefined
    const savedWallpaper = useWallpaper(activeBatch, wallpaperInvoke, context.pollIntervalMs ?? 2000, pageSize || 20, refreshKey, 1, pinnedWallpaperRunId, pane.mounted)
    const wallpaper = { ...savedWallpaper, page(index: number) {
      const imageVersionId = savedWallpaper.value?.itemIndex?.[index]?.imageVersionId
      if (activeBatch) onNavigate?.({ view: 'image', sourceRunId: activeBatch.runId, imageVersionId, runId: navigation?.runId })
      savedWallpaper.page(index)
    } }
    const openWorker = React.useCallback((worker: WallpaperWorkerSession) => pane.openWorker({ ...worker, imageVersionId: wallpaper.item?.imageVersionId }), [pane.openWorker, wallpaper.item?.imageVersionId])
    const requestedImageIndex = navigation?.imageVersionId ? savedWallpaper.value?.itemIndex?.findIndex(item => item.imageVersionId === navigation.imageVersionId) : undefined
    const routePending = (!!navigation?.runId && savedWallpaper.loading)
      || (navigation?.view === 'image' && !!navigation.imageVersionId && (
        savedWallpaper.loading
        || (!!savedWallpaper.value && (
          savedWallpaper.sourceId !== navigation.sourceRunId
          || (requestedImageIndex !== undefined && requestedImageIndex >= 0 && savedWallpaper.value.state.items[0]?.imageVersionId !== navigation.imageVersionId)
        ))
      ))
    React.useEffect(() => {
      if (navigation?.view === 'image' && requestedImageIndex !== undefined && requestedImageIndex >= 0 && savedWallpaper.offset !== requestedImageIndex) savedWallpaper.page(requestedImageIndex)
    }, [navigation?.imageVersionId, navigation?.view, requestedImageIndex, savedWallpaper.offset, savedWallpaper.page])
    React.useEffect(() => {
      if (!activeBatch || navigation?.sourceRunId && activeBatch.runId !== navigation.sourceRunId) return
      const current = savedWallpaper.sourceId === activeBatch.runId ? savedWallpaper.value : undefined
      onLocation?.({ sourceRunId: activeBatch.runId, runId: current?.runId ?? activeBatch.runId, sessionId: activeBatch.sessionId, imageVersionId: current?.state.items[0]?.imageVersionId, imageIndex: savedWallpaper.offset, imageCount: current?.total ?? activeBatch.wallpaper?.total ?? activeBatch.matched ?? 0 })
    }, [activeBatch?.runId, activeBatch?.sessionId, activeBatch?.wallpaper?.total, activeBatch?.matched, savedWallpaper.sourceId, savedWallpaper.value?.runId, savedWallpaper.value?.state.items[0]?.imageVersionId, savedWallpaper.offset, savedWallpaper.value?.total, navigation?.sourceRunId, onLocation])
    const lastWallpaperRefresh = React.useRef('')
    React.useEffect(() => {
      const key = wallpaper.value?.runId && !navigation?.runId ? `${wallpaper.value.runId}:${wallpaper.value.status}` : ''
      if (!key || lastWallpaperRefresh.current === key) return
      lastWallpaperRefresh.current = key
      actions.refresh()
    }, [wallpaper.value?.runId, wallpaper.value?.status, navigation?.runId, actions])
    React.useEffect(() => { if (pendingSettings && wallpaper.sourceId === pendingSettings) { setPendingSettings(''); wallpaper.openSettings() } }, [pendingSettings, wallpaper.sourceId])
    for (const batch of batches) if (batch.launchId) preparations.current.delete(batch.launchId)
    const pending: LaunchCard[] = state.batchId ? [] : launches.entries.filter(entry => !batches.some(batch => batch.launchId === entry.id || entry.runIds.includes(batch.runId)) && (preparations.current.has(entry.id) || entry.status !== 'accepted' || !entry.runIds.length || !!entry.runStatus && activeTask(entry.runStatus))).map(entry => ({ id: entry.id, input: entry.input, stage: entry.stage, status: entry.status, sessionId: entry.sessionId, ...(entry.sessionReady === undefined ? {} : { sessionReady: entry.sessionReady }), runIds: entry.runIds, ...(entry.runStatus ? { runStatus: entry.runStatus } : {}), ...(entry.stopping ? { stopping: true } : {}), createdAt: entry.createdAt, ...(entry.error ? { errorCode: entry.error.code } : {}) }))
    if (!state.batchId && launches.submission && !batches.some(batch => batch.launchId === launches.submission!.input.operationId) && !pending.some(entry => entry.id === launches.submission!.input.operationId)) pending.push({ id: launches.submission.input.operationId, input: launches.submission.input, stage: launches.submission.status === 'submitting' ? 'preparing' : launches.submission.status, status: launches.submission.status === 'submitting' ? 'working' : launches.submission.status, ...(launches.submission.error ? { errorCode: launches.submission.error } : {}) })
    for (const launch of pending) preparations.current.add(launch.id)
    const seen = new Set<string>()
    const displayedBatches = batches.map(batch => {
      const value = navigation?.runId && savedWallpaper.value?.runId === navigation.runId && savedWallpaper.value.sourceRunId === batch.runId ? savedWallpaper.value : undefined
      if (!value) return batch
      const counts = value.counts
      return { ...batch, wallpaper: { runId: value.runId, status: value.status, total: value.total, ...(value.expansionTest ? { stopAfter: 'expansion-preview' as const, previewReady: value.previewReady ?? 0 } : {}), planned: counts.planned ?? 0, rendered: counts.rendered ?? 0, reviewed: counts.reviewed ?? 0, passed: counts.passed ?? 0, attention: (counts.rejected ?? 0) + (counts['needs-review'] ?? 0) + (counts['technical-failed'] ?? 0), budgetStopped: value.state.budgetStopped, errorCode: value.errorCode, counts } }
    })
    const lanes: Lane[] = displayedBatches.map(batch => { const id = layout.lane(batch.launchId, batch.runId, launches.entries.find(entry => entry.id === batch.launchId)?.runIds ?? []); seen.add(id); return { id, batch } })
    for (const launch of pending) if (!seen.has(launch.id)) lanes.push({ id: launch.id, launch })
    if (!lanes.length) lanes.push({ id: 'current' })
    const allLanes = [...lanes]
    const currentLane = lanes.find(lane => lane.batch?.runId === focused || lane.launch?.id === focused) ?? lanes.find(lane => lane.launch?.status === 'working') ?? lanes.find(lane => lane.batch?.runId === activeBatch?.runId) ?? lanes[0]!
    const currentPhase = currentLane.batch ? workflowBatchPhase(currentLane.batch) : currentLane.launch ? workflowLaunchPhase(currentLane.launch) : 'idle'
    const mainSessionId = currentLane.batch?.sessionId ?? (currentLane.launch ? preparedSession(currentLane.launch) : undefined) ?? fallbackMainSessionId
    const executionSessions = wallpaperExecutionSessions(wallpaper, mainSessionId)
    const executionOpen = pane.phase === 'open', executionRole = executionSessions?.[pane.role] ? pane.role : 'root'
    const openExecution = pane.open
    if (!overview) lanes.splice(0, lanes.length, currentLane)
    const nodes: FlowNode[] = [], edges: WorkflowEdge[] = []
    const imageView = !!wallpaper.sourceId && imageFlowSource === wallpaper.sourceId
    const imageId = wallpaper.item?.imageVersionId ?? wallpaper.itemIndex?.[wallpaper.offset]?.imageVersionId ?? String(wallpaper.offset)
    const inspected = imageHistory?.source === wallpaper.sourceId && imageHistory?.image === imageId && imageHistory?.revision === wallpaper.attempt?.revision ? imageHistory?.stage : undefined
    const imageUnavailable = requestedImageIndex === -1 && savedWallpaper.sourceId === navigation?.sourceRunId
    const runAction = async (work: () => Promise<void>) => {
      if (opening) return
      setOpening(true); setOpenError(false)
      try { await work() } catch (error) { if (alive.current) setOpenError(true) } finally { if (alive.current) setOpening(false) }
    }
    const removalTargets = (targets: FlowNode[]): Omit<Removal, 'operationId'>[] => {
      const unique = new Map<string, Omit<Removal, 'operationId'>>()
      for (const node of targets) {
        const { batch, launch } = node.data
        const target: WorkflowHistoryTarget | undefined = batch?.launchId ? { kind: 'launch', id: batch.launchId } : batch ? { kind: 'run', id: batch.runId } : launch ? { kind: 'launch', id: launch.id } : undefined
        if (!target) continue
        const key = `${target.kind}:${target.id}`, prior = unique.get(key)
        const active = batch ? !removable(batch.status) || !!batch.wallpaper && !removable(batch.wallpaper.status) : launch?.status !== 'stopped'
        unique.set(key, { target, label: prior?.label ?? node.data.label, active: !!prior?.active || active })
      }
      return [...unique.values()]
    }
    const requestDelete = (targets: FlowNode[]) => {
      if (deletingRef.current || state.deleting.length) return
      const selection = removalTargets(targets)
      if (!selection.length) return
      setContextMenu(null); setDeleteErrors([]); setDeleteProgress({ completed: 0, total: selection.length })
      setDeleteTargets(selection.map(target => ({ ...target, operationId: crypto.randomUUID() })))
    }
    const closeDelete = () => { setDeleteTargets(null); if (!deletingRef.current) setDeleteErrors([]); canvasRef.current?.focus({ preventScroll: true }) }
    const confirmDelete = async () => {
      if (!deleteTargets?.length || deletingRef.current) return
      deletingRef.current = true; setDeleting(true)
      const targets = deleteTargets, failed: Removal[] = [], errors: { label: string; code: string }[] = []
      setDeleteErrors([]); setDeleteProgress({ completed: 0, total: targets.length })
      try {
        for (let index = 0; index < targets.length; index++) {
          if (!alive.current) break
          const item = targets[index]!
          try {
            const receipt = await actions.removeWorkflow({ styleId, target: item.target, operationId: item.operationId, stopActive: true })
            if (!alive.current) break
            context.launches.forget(receipt.launchIds)
            const removed = new Set<string>([...receipt.runIds, ...receipt.launchIds]), keepNode = (id: string) => !removed.has(planningImageLane(id) ?? id.slice(0, id.lastIndexOf(':')))
            layout.forget([...removed])
            for (const id of removed) { rows.current.delete(id); preparations.current.delete(id) }
            setSelected(current => new Set([...current].filter(keepNode)))
            setFocused(current => removed.has(current) ? '' : current); setPendingSettings(current => removed.has(current) ? '' : current)
            setPreview(current => current && removed.has(current.batchId) ? null : current)
          } catch (error) {
            failed.push(item)
            errors.push({ label: item.label, code: error && typeof error === 'object' && 'code' in error && typeof error.code === 'string' ? error.code : 'workflow-delete-failed' })
          }
          if (alive.current) setDeleteProgress({ completed: index + 1, total: targets.length })
        }
        if (alive.current) {
          setDeleteTargets(failed.length ? failed : null); setDeleteErrors(errors)
          setNotice({ id: ++noticeId.current, success: !failed.length })
          if (!failed.length) canvasRef.current?.focus({ preventScroll: true })
        }
      } finally { deletingRef.current = false; if (alive.current) setDeleting(false) }
    }
    let hasCollapsibleStacks = false
    const allAutomaticPositions: Record<string, { x: number; y: number }> = {}
    const defaultKindWidth = (kind: WorkflowNodeKind, folded: boolean) => kind === 'results' ? 440 : ['downloading', 'planning', 'rendering', 'reviewing'].includes(kind) ? 340 : folded ? 280 : 300
    const defaultKindHeight = (kind: WorkflowNodeKind, folded: boolean) => folded ? 62 : kind === 'results' ? 360 : 220
    const kindGroup = (kind: WorkflowNodeKind) => kind === 'references' || kind === 'dataset' ? 'prep' : kind === 'results' ? 'results' : 'crop'
    for (const lane of lanes) {
      if (lane.id !== 'current' && !rows.current.has(lane.id)) rows.current.set(lane.id, rows.current.size)
      const row = rows.current.get(lane.id) ?? 0, batch = lane.batch
      const profileId = batch?.workflowSource?.modelProfileId ?? lane.launch?.input.modelProfileId ?? context.style.modelProfile?.id
      const entries = datasets.entries.filter(entry => entry.styleId === styleId && (batch?.datasetId ? entry.exportId === batch.datasetId || entry.duplicateExports?.some(copy => copy.exportId === batch.datasetId) : entry.modelProfileId === profileId))
      const dataset = entries.find(entry => entry.sampleScope === 'all' && entry.status === 'completed') ?? entries.find(entry => entry.status === 'completed') ?? entries[0]
      const showDataset = !!dataset || !!batch?.workflowSource || !!lane.launch || !!context.style.modelProfile || !!context.analysis || context.style.referenceIds.length > 0 || !!context.referenceTask && galleryTaskActive(context.referenceTask.status) || datasets.submissions.some(item => item.styleId === styleId)
      const detailed = !!batch && batch.runId === wallpaper.sourceId
      const hasWallpaper = !!batch?.wallpaper || detailed && !!wallpaper.value
      const downstream = hasWallpaper || !!batch?.wallpaperRequested

      const previewOnly = batch?.wallpaper?.stopAfter === 'expansion-preview' || detailed && wallpaper.value?.expansionTest || lane.launch?.input.wallpaperStopAfter === 'expansion-preview'
      const availableKinds: WorkflowNodeKind[] = ['references', ...(showDataset ? ['dataset' as const] : []), ...(batch || lane.launch ? ['results' as const] : []), ...(downstream ? previewOnly ? ['downloading', 'planning'] as const : ['downloading', 'planning', 'reviewing'] as const : [])]
      const summary = detailed && wallpaper.value ? wallpaper.value : batch?.wallpaper, counts = summary?.counts ?? {}
      const reached = new Set<WorkflowNodeKind>(['references'])
      if (dataset || batch?.workflowSource || context.style.modelProfile || context.analysis || lane.launch?.stage === 'preparing-dataset') reached.add('dataset')
      if (batch || lane.launch) reached.add('results')
      if ((counts.downloaded ?? 0) > 0 || (counts.downloading ?? 0) > 0 || (counts.downloadingFailed ?? 0) > 0 || summary?.errorCode || batch?.postProcessingError) reached.add('downloading')
      if (['planned', 'planning', 'rendered', 'rendering', 'planningFailed', 'planningAttention', 'renderingFailed', 'renderingAttention'].some(key => (counts[key] ?? 0) > 0)) reached.add('planning')
      if (['reviewed', 'reviewing', 'passed', 'rejected', 'reviewingFailed', 'reviewingAttention'].some(key => (counts[key] ?? 0) > 0)) reached.add('reviewing')
      const reachedIndex = availableKinds.reduce((last, kind, index) => reached.has(kind) ? index : last, 0)
      const kinds = availableKinds.slice(0, reachedIndex + 2)
      const label = batch || lane.launch ? `${t('workflowBatch')} ${lane.id.slice(0, 8)} · ${batch?.createdAt || lane.launch?.createdAt ? new Date(batch?.createdAt ?? lane.launch!.createdAt!).toLocaleString() : t('searchLaunchBadgePreparing')}` : t('workflowCurrent')
      const nodeId = (kind: WorkflowNodeKind) => `${lane.id}:${kind}`

      const resultsIndex = kinds.indexOf('results')
      const beforeResults = batch?.agents && resultsIndex >= 0 ? kinds.slice(0, resultsIndex) : kinds
      const afterResults = batch?.agents && resultsIndex >= 0 ? kinds.slice(resultsIndex) : []
      const laneStageGroups: string[][] = []
      const laneDagNodes: { id: string; width: number; height?: number; column: number; group?: string }[] = []
      let columnCursor = 0

      for (const kind of beforeResults) {
        const id = nodeId(kind)
        const folded = collapsed[id] ?? (!!batch && (kind === 'references' || kind === 'dataset'))
        const width = layout.sizes[id]?.width ?? defaultKindWidth(kind, folded)
        const height = layout.measuredDimensions(id)?.height ?? layout.sizes[id]?.height ?? defaultKindHeight(kind, folded)
        laneStageGroups.push([id])
        laneDagNodes.push({ id, width, height, column: columnCursor++, group: kindGroup(kind) })
      }

      const stageSpecs: {
        id: string
        stage: SearchCanvasStage
        taskId?: string | undefined
        suffix?: string | undefined
        phase: WorkflowPhase
        stacked?: StackedDeckMeta | undefined
        ordinal: number
        column: number
        width: number
      }[] = []

      if (batch?.agents) {
        const contextCount = beforeResults.length
        for (const [index, stage] of searchCanvasStages.entries()) {
          const stageTasks = Object.values(batch.agents.tasks).filter(task => task.stage === stage)
          if (stage === 'planning' || stageTasks.length <= 1) {
            const id = `${lane.id}:search-${stage}`
            const only = stageTasks[0]
            const width = layout.sizes[id]?.width ?? 340
            const height = layout.measuredDimensions(id)?.height ?? layout.sizes[id]?.height ?? 180
            laneStageGroups.push([id])
            laneDagNodes.push({ id, width, height, column: columnCursor, group: 'search' })
            stageSpecs.push({ id, stage, ...(only ? { taskId: only.taskId } : {}), phase: searchAgentPhase(batch, stage, only?.taskId), ordinal: contextCount + index + 1, column: columnCursor++, width })
            continue
          }
          if (stageTasks.length > STACK_COLLAPSE_THRESHOLD) hasCollapsibleStacks = true
          const stackKey = `${lane.id}:${stage}`
          const partition = partitionStageBranches(stageTasks, {
            expanded: allExpanded || expandedStacks.has(stackKey),
            maxExpanded: stageBranchLimits[stackKey] ?? MAX_EXPANDED_BRANCHES,
            isPrimary: task => task.status === 'running' || task.status === 'failed',
            comparePriority: (a, b) => taskBranchPriority(a.status) - taskBranchPriority(b.status),
          })
          if (partition.mode === 'stacked') {
            const id = `${lane.id}:search-${stage}:stack`
            const width = layout.sizes[id]?.width ?? 300
            const height = layout.measuredDimensions(id)?.height ?? layout.sizes[id]?.height ?? 162
            laneStageGroups.push([id])
            laneDagNodes.push({ id, width, height, column: columnCursor, group: 'search' })
            stageSpecs.push({
              id,
              stage,
              taskId: partition.lead.taskId,
              suffix: ':stack',
              phase: searchAgentPhase(batch, stage),
              stacked: {
                total: partition.items.length,
                hidden: partition.hidden,
                onExpand: () => setExpandedStacks(current => new Set([...current, stackKey])),
              },
              ordinal: contextCount + index + 1,
              column: columnCursor++,
              width,
            })
          } else {
            const ids: string[] = []
            for (const [branchIndex, task] of partition.items.entries()) {
              const suffix = `:branch-${branchIndex}`
              const id = `${lane.id}:search-${stage}${suffix}`
              const width = layout.sizes[id]?.width ?? 300
              const height = layout.measuredDimensions(id)?.height ?? layout.sizes[id]?.height ?? 118
              ids.push(id)
              laneDagNodes.push({ id, width, height, column: columnCursor, group: 'search' })
              stageSpecs.push({ id, stage, taskId: task.taskId, suffix, phase: searchAgentPhase(batch, stage, task.taskId), ordinal: contextCount + index + 1, column: columnCursor, width })
            }
            if (partition.overflow.length > 0) {
              const overflowLead = partition.overflow[0]!
              const overflowId = `${lane.id}:search-${stage}:overflow`
              const width = layout.sizes[overflowId]?.width ?? 300
              const height = layout.measuredDimensions(overflowId)?.height ?? layout.sizes[overflowId]?.height ?? 162
              ids.push(overflowId)
              laneDagNodes.push({ id: overflowId, width, height, column: columnCursor, group: 'search' })
              stageSpecs.push({
                id: overflowId,
                stage,
                taskId: overflowLead.taskId,
                suffix: ':overflow',
                phase: searchAgentPhase(batch, stage, overflowLead.taskId),
                stacked: {
                  total: partition.overflow.length,
                  hidden: partition.overflow.length,
                  actionLabel: t('workflowExpandMoreBranches').replace('{count}', String(Math.min(EXPAND_BRANCH_STEP, partition.overflow.length))),
                  onExpand: () => setStageBranchLimits(current => ({ ...current, [stackKey]: (current[stackKey] ?? MAX_EXPANDED_BRANCHES) + EXPAND_BRANCH_STEP })),
                },
                ordinal: contextCount + index + 1,
                column: columnCursor,
                width,
              })
            }
            laneStageGroups.push(ids)
            columnCursor++
          }
        }
        for (const kind of afterResults) {
          const id = nodeId(kind)
          const folded = collapsed[id] ?? false
          const width = layout.sizes[id]?.width ?? defaultKindWidth(kind, folded)
          const height = layout.measuredDimensions(id)?.height ?? layout.sizes[id]?.height ?? defaultKindHeight(kind, folded)
          laneStageGroups.push([id])
          laneDagNodes.push({ id, width, height, column: columnCursor++, group: kindGroup(kind) })
        }
      }

      const laneDagEdges = buildStageEdges(laneStageGroups)
      const laneTrunkRatios = computeStageTrunkRatios(laneStageGroups)
      const lanePositions = computeStaggeredDagLayout(laneDagNodes, laneDagEdges, {
        colSpacing: 124,
        groupSpacing: 148,
        rowGap: 24,
        branchStaggerY: 0,
        baseY: row * 720,
      })
      Object.assign(allAutomaticPositions, lanePositions)

      for (const kind of kinds) {
        const id = nodeId(kind)
        const slot = kinds.indexOf(kind) + (batch?.agents && kinds.indexOf(kind) >= kinds.indexOf('results') ? searchCanvasStages.length : 0)
        const folded = collapsed[id] ?? (!!batch && (kind === 'references' || kind === 'dataset'))
        const defaultWidth = defaultKindWidth(kind, folded)
        const at = layout.position(id, kind, lane.id, lanePositions[id] ?? { x: slot * (defaultWidth + 124), y: row * 720 })
        const phase = !reached.has(kind) ? 'blocked' : kind === 'planning' && batch?.wallpaper ? workflowWallpaperPhase(batch.wallpaper) : nodePhase({ kind, batch, context, dataset, launch: lane.launch, focused: detailed, wallpaper })
        const size = layout.sizes[id] ?? { width: defaultWidth }
        // Controlled replacements must retain observed dimensions so ReactFlow keeps measured handles visible.
        const measured = layout.measuredDimensions(id)
        nodes.push({ id, type: 'workflow', position: at, ...(measured ? { measured } : {}), selected: selected.has(id), style: { width: size.width }, dragHandle: '.vc-flow-node-titlebar', data: {
          kind, ...(batch?.agents ? { searchOrdinal: slot + 1 } : {}), upcoming: !reached.has(kind), processing: kind === 'planning', finals: kind === 'reviewing', phase, size, resize: value => layout.resize(id, value, folded), beginResize: () => { navigated.current = true; setInteracting(true) }, endResize: () => { setInteracting(false); layout.save(instance?.getViewport()) }, resetSize: () => layout.resetSize(id), laneId: lane.id, label, launch: lane.launch, focused: detailed, collapsed: folded, collapse: () => setCollapsed(value => ({ ...value, [id]: !folded })), focus: () => { if (batch) { setFocused(batch.runId); setImageFlowSource(batch.runId); onNavigate?.({ view: 'image', sourceRunId: batch.runId, imageVersionId: wallpaper.sourceId === batch.runId ? wallpaper.value?.state.items[0]?.imageVersionId : undefined, runId: navigation?.sourceRunId === batch.runId ? navigation.runId : undefined }); setSelected(new Set()); setContextMenu(null) } }, settings: () => { if (batch) { setFocused(batch.runId); setPendingSettings(batch.runId) } }, context: { ...context, onSearch: () => context.onSearch(notes) }, t, dataset, datasets, batch, wallpaper,
          loading: state.loading, opening, refreshKey, pageSize: pageSize || 8, deleting: deleting || state.deleting.length > 0, appearances: appearances.current, receiving: false, hasInput: kind !== 'references', hasOutput: kind !== kinds.at(-1), openExecution, openWorker,
          resume: () => { if (batch?.launchId) void runAction(async () => { await context.launches.retry(batch.launchId!); await actions.refresh() }) },
          preview: imageId => { if (batch) setPreview({ batchId: batch.runId, imageId }) }, open: () => { if (batch) void runAction(() => onOpen(batch.runId, batch.sessionId)) }, crop: imageId => { if (batch) void runAction(() => context.onCrop(batch, imageId)) },
          remove: () => requestDelete(nodes.filter(node => node.data.laneId === lane.id)), moreImages: () => batch ? actions.moreImages(batch.runId) : Promise.resolve(),
        } })
      }
      if (batch?.agents) {
        const template = nodes.find(node => node.id === nodeId('results'))!
        const { measured: _templateMeasured, ...templateNode } = template
        for (const spec of stageSpecs) {
          const folded = collapsed[spec.id] ?? false
          const size = layout.sizes[spec.id] ?? { width: spec.width }
          const dagAt = lanePositions[spec.id] ?? { x: spec.column * (spec.width + 124), y: row * 720 }
          nodes.push({
            ...templateNode,
            type: spec.stacked ? 'workflowStacked' : 'workflow',
            id: spec.id,
            selected: selected.has(spec.id),
            position: layout.position(spec.id, 'results', lane.id, dagAt),
            ...(layout.measuredDimensions(spec.id) ? { measured: layout.measuredDimensions(spec.id)! } : {}),
            style: { width: size.width },
            data: {
              ...template.data,
              openWorker: worker => { setFocused(batch.runId); setExecutionRequest({ runId: batch.runId, worker }) },
              openExecution: () => { setFocused(batch.runId); setExecutionRequest({ runId: batch.runId }) },
              searchStage: spec.stage,
              searchOrdinal: spec.ordinal,
              searchTaskId: spec.taskId,
              searchBranchSuffix: spec.suffix,
              stacked: spec.stacked,
              phase: spec.phase,
              size,
              collapsed: folded,
              collapse: () => setCollapsed(value => ({ ...value, [spec.id]: !folded })),
              resize: value => layout.resize(spec.id, value, folded),
              resetSize: () => layout.resetSize(spec.id),
              hasInput: true,
              hasOutput: true,
            },
          })
        }
      }
      const laneNodes = new Map(nodes.filter(node => node.data.laneId === lane.id).map(node => [node.id, node]))
      for (const edge of laneDagEdges) {
        const destination = laneNodes.get(edge.target), origin = laneNodes.get(edge.source)
        if (!destination || !origin) continue
        const waitingForInput = !destination.data.upcoming && origin.data.phase === 'running' && ['queued', 'idle'].includes(destination.data.phase)
        destination.data.receiving = waitingForInput || destination.data.phase === 'running'
        edges.push(connection(`${lane.id}:${edge.source}-${edge.target}`, edge.source, edge.target, destination.data.phase, waitingForInput, laneTrunkRatios.get(`${edge.source}->${edge.target}`)))
      }

    }
    connectPorts(nodes, edges, motionEpoch.current)
    const imageWaiting = navigation?.view === 'image' && (!imageView || !nodes.some(node => node.data.kind === 'planning' && node.data.batch?.runId === wallpaper.sourceId))
    const navigationLoading = !imageUnavailable && !imageWaiting && !wallpaper.error && !state.error && !openError && !launches.error && (routePending || state.loading && !page || wallpaper.loading)
    const focusNodes = (laneId: string) => {
      const laneNodes = nodes.filter(node => node.data.laneId === laneId)
      if (currentLane.batch?.agents) return laneNodes
      const target = laneNodes.findIndex(node => ['failed', 'attention', 'running', 'paused'].includes(node.data.phase))
      const delivery = laneNodes.findIndex(node => node.data.kind === 'reviewing')
      const index = target >= 0 ? target : delivery >= 0 ? delivery : Math.max(0, laneNodes.findIndex(node => node.data.kind === 'results'))
      return laneNodes.slice(Math.max(0, index - 1), index + 1)
    }
    const topology = nodes.map(node => node.id).join('|')
    const focusTarget = focusNodes(currentLane.id).map(node => node.id).join('|')
    const reconciledGeometry = React.useRef(''), geometryKey = `${topology}#${layout.geometryRevision}`
    React.useLayoutEffect(() => {
      if (interacting || reconciledGeometry.current === geometryKey) return
      reconciledGeometry.current = geometryKey
      layout.reconcile(instance?.getViewport(), undefined, allAutomaticPositions)
    }, [geometryKey, interacting])
    const followedLaunches = React.useRef(new Set<string>())
    const preparingId = launches.submission?.input.operationId ?? launches.entries.find(entry => entry.status === 'working')?.id
    React.useEffect(() => {
      if (!instance || navigated.current || navigation?.view === 'results' || imageView) return
      let second = 0
      const first = requestAnimationFrame(() => { second = requestAnimationFrame(() => {
        if (navigated.current) return
        if (preparingId && !followedLaunches.current.has(preparingId) && lanes.some(lane => lane.id === preparingId)) {
          followedLaunches.current.add(preparingId); setSelected(new Set([`${preparingId}:results`]))
        }
        void instance.fitView({ nodes: overview ? nodes : focusNodes(currentLane.id), padding: 0.12, maxZoom: 1 })
      }) })
      return () => { cancelAnimationFrame(first); cancelAnimationFrame(second) }
    }, [instance, preparingId, topology, focusTarget, overview])
    const previewBatch = batches.find(item => item.runId === preview?.batchId)
    const selectedTargets = removalTargets(nodes.filter(node => selected.has(node.id)))
    const fit = (laneId?: string) => { navigated.current = true; void instance?.fitView({ ...(laneId ? { nodes: nodes.filter(node => node.data.laneId === laneId) } : {}), padding: 0.12, maxZoom: 1 }) }
    const selectedLane = nodes.find(node => selected.has(node.id))?.data.laneId
    const focusBatch = () => { const lane = lanes.find(item => item.id === selectedLane) ?? lanes.find(item => item.batch?.runId === activeBatch?.runId) ?? lanes.at(-1); if (lane) fit(lane.id) }
    const editNotes = (value: string) => { setNotes(value); try { window.localStorage.setItem(`visual-curator:canvas-brief:${styleId}`, value); setNotesSaved(true) } catch (error) { setNotesSaved(false) } }
    const closeStyle = () => { setStyleOpen(false); styleToggle.current?.focus({ preventScroll: true }) }
    const openMenu = (event: import('react').MouseEvent, targets: FlowNode[]) => {
      if (event.target instanceof Element && event.target.closest('input, textarea, [contenteditable="true"]')) return
      event.preventDefault(); event.stopPropagation()
      const first = targets[0]
      if (!first) return
      const ids = targets.length > 1 ? targets.map(node => node.id) : selected.has(first.id) ? nodes.filter(node => selected.has(node.id)).map(node => node.id) : [first.id]
      const origin = event.target instanceof Element ? event.target.closest<HTMLElement>('.react-flow__node') : null
      const rect = origin?.getBoundingClientRect()
      setSelected(new Set(ids)); setContextMenu({ x: event.clientX || rect?.left || 0, y: event.clientY || rect?.top || 0, ids, origin })
      if (first.data.batch) setFocused(first.data.batch.runId)
    }
    const arrangeNodes = () => {
      rows.current = new Map(lanes.map((lane, index) => [lane.id, index]))
      layout.place(allAutomaticPositions, true)
      requestAnimationFrame(() => fit())
    }
    const menuNodes = contextMenu ? nodes.filter(node => contextMenu.ids.includes(node.id)) : []
    const menuEntries: MenuEntry[] = [], menuActions = new Map<string, () => void>()
    const addMenuAction = (id: string, label: string, action: () => void, disabled = false) => { menuEntries.push({ id, label, disabled }); if (!disabled) menuActions.set(id, action) }
    if (menuNodes.length) {
      const ids = menuNodes.map(node => node.id), first = menuNodes[0]!
      menuEntries.push({ type: 'label', id: 'heading', text: ids.length > 1 ? t('workflowSelectionMenu').replace('{count}', String(ids.length)) : t('workflowNodeMenu') })
      addMenuAction('focus', t('workflowFocusSelection'), () => { navigated.current = true; void instance?.fitView({ nodes: menuNodes, padding: 0.2, maxZoom: 1 }) })
      addMenuAction('batch', t('workflowFocusBatch'), () => fit(first.data.laneId))
      addMenuAction('collapse', t('workflowCollapseSelection'), () => setCollapsed(current => ({ ...current, ...Object.fromEntries(ids.map(id => [id, true])) })))
      addMenuAction('expand', t('workflowExpandSelection'), () => setCollapsed(current => ({ ...current, ...Object.fromEntries(ids.map(id => [id, false])) })))
      addMenuAction('size', t('workflowResetSelection'), () => { for (const id of ids) layout.resetSize(id) })
      const removals = removalTargets(menuNodes)
      if (removals.length) addMenuAction('delete-workflows', t('workflowDeleteSelected').replace('{count}', String(removals.length)), () => requestDelete(menuNodes), deleting || state.deleting.length > 0)
      if (ids.length === 1) {
        const data = first.data, batch = data.batch
        menuEntries.push({ type: 'separator', id: 'operations' })
        if (data.kind === 'references') {
          addMenuAction('references', t('workflowCurrentReferences'), data.context.onReferences)
          const runId = batch?.workflowSource ? batch.workflowSource.analysisRunId : data.context.analysis?.runId
          if (runId) addMenuAction('analysis', t('workflowAnalysisDetails'), () => data.context.onAnalysis(runId))
        } else if (data.kind === 'dataset' && (data.dataset || !batch?.workflowSource)) addMenuAction('dataset', t('workflowDatasetDetails'), () => data.context.onDatasets(data.dataset?.id))
        if (batch?.continuation?.allowed && batch.launchId) addMenuAction('resume-search', t('resume'), data.resume, data.opening)
        if (batch) addMenuAction('details', t('taskRunInformation'), data.open, data.opening)
        const launch = data.launch
        if (data.kind === 'results' && launch) {
          const sessionId = preparedSession(launch)
          if (sessionId) addMenuAction('search-session', t('workflowOpenSearchSession'), () => { data.context.launches.openSession(sessionId) })
          if (stoppableLaunch(launch)) addMenuAction('stop-search', t('searchLaunchStop'), () => { void runAction(async () => { await data.context.launches.stop(launch.id); await actions.refresh() }) }, data.opening || launch.stopping)
        }
        if (data.kind === 'results' && batch?.kind === 'search') addMenuAction('wallpapers', t('wallpaperStartBatch'), data.settings, !data.wallpaper.enabled || data.wallpaper.busy || batch.status !== 'completed' || !batch.matched)
        const current = data.wallpaper.value
        if (['downloading', 'planning', 'rendering', 'reviewing'].includes(data.kind) && current?.sourceRunId === batch?.runId && current) {
          const unfinished = ['queued', 'downloading', 'planning', 'rendering', 'reviewing', 'technical-failed'].some(status => (current.counts[status] ?? 0) > 0)
          if (activeTask(current.status)) addMenuAction('pause', t('wallpaperPause'), () => data.wallpaper.control('pause'), data.wallpaper.busy)
          else if (['paused', 'interrupted'].includes(current.status)) addMenuAction('resume', t('wallpaperResume'), () => data.wallpaper.control('resume'), data.wallpaper.busy)
          else if (unfinished) addMenuAction('continue', t('wallpaperContinue'), data.wallpaper.continue, data.wallpaper.busy)
          const imageId = data.image?.id, plan = imageId ? current.state.items.find(item => item.imageVersionId === imageId)?.attempts.at(-1) : data.wallpaper.attempt
          if (data.kind === 'planning' && plan) addMenuAction('plan', t('wallpaperEditPlan'), imageId ? () => data.wallpaper.editImagePlan(imageId) : data.wallpaper.editPlan, data.wallpaper.busy || activeTask(current.status))
          if (!removable(current.status)) addMenuAction('cancel', t('wallpaperCancel'), () => data.wallpaper.control('cancel'), data.wallpaper.busy)
        }
      }
      menuEntries.push({ type: 'separator', id: 'selection' })
      addMenuAction('clear', t('workflowClearSelection'), () => setSelected(new Set()))
    }
    const [batchPickerTarget, setBatchPickerTarget] = React.useState<HTMLElement | null>(null)
    const [actionsTarget, setActionsTarget] = React.useState<HTMLElement | null>(null)
    React.useLayoutEffect(() => {
      setBatchPickerTarget(context.batchPickerId ? document.getElementById(context.batchPickerId) : null)
      setActionsTarget(context.actionsTargetId ? document.getElementById(context.actionsTargetId) : null)
    }, [context.batchPickerId, context.actionsTargetId])
    const hasBatchOrLaunch = allLanes.some(lane => lane.batch || lane.launch)
    const batchPicker = hasBatchOrLaunch
      ? <SelectField label={t('taskBatchFilter')} value={overview ? '__all' : currentLane.batch?.runId ?? currentLane.launch?.id ?? ''} options={[{ value: '__all', label: t('taskAllBatches') }, ...allLanes.filter(lane => lane.batch || lane.launch).map(lane => ({ value: lane.batch?.runId ?? lane.launch!.id, label: `${t('workflowBatch')} ${lane.id.slice(0, 8)} · ${lane.batch?.createdAt || lane.launch?.createdAt ? new Date(lane.batch?.createdAt ?? lane.launch!.createdAt!).toLocaleString() : t('searchLaunchBadgePreparing')}` }))]} disabled={state.deleting.length > 0} onChange={value => { setPreview(null); setSelected(new Set()); setOverview(value === '__all'); setImageFlowSource(''); if (value !== '__all') setFocused(value); onNavigate?.({ view: 'canvas', sourceRunId: value === '__all' ? '' : value }); navigated.current = false }} />
      : <span className="vc-workflow-empty-batch">{t('workflowNoBatchesYet')}</span>
    const batchHeading = <div className="vc-workflow-heading"><span>{allLanes.filter(lane => lane.batch || lane.launch).length} {t('workflowBatchUnit')}</span>{currentLane.batch && <><Tag tone={currentPhase === 'failed' ? 'danger' : currentPhase === 'completed' ? 'success' : currentLane.batch.status === 'cancelling' || ['attention', 'paused'].includes(currentPhase) ? 'warning' : ['running', 'queued'].includes(currentPhase) ? 'info' : 'neutral'}>{t(currentLane.batch.status === 'cancelling' ? 'cancelling' : currentPhase === 'failed' ? 'failed' : workflowPhaseKeys[currentPhase])}</Tag><small>{currentLane.batch.matched} / {currentLane.batch.targetCount ?? currentLane.batch.matched}{currentLane.batch.wallpaper ? ` · ${currentLane.batch.wallpaper.stopAfter === 'expansion-preview' ? currentLane.batch.wallpaper.previewReady ?? 0 : currentLane.batch.wallpaper.passed} / ${currentLane.batch.wallpaper.total}` : ''}</small></>}</div>
    const isImageRoute = navigation?.view === 'image' || imageView
    const planningNode = imageView ? nodes.find(node => node.data.kind === 'planning' && node.data.batch?.runId === wallpaper.sourceId) : undefined
    const toolbarHidden = (isImageRoute && !planningNode) || (!!actionsTarget && !isImageRoute) || (!!batchPickerTarget && !!wallpaper.value && !isImageRoute)
    const toggleExpandBranches = () => { setAllExpanded(value => !value); setExpandedStacks(new Set()); setStageBranchLimits({}) }
    const expandAllButton = hasCollapsibleStacks && !isImageRoute ? <Button size="sm" variant="ghost" onClick={toggleExpandBranches}>{t(allExpanded ? 'workflowStackBranches' : 'workflowExpandBranches')}</Button> : null
    const renderStyleButton = (attachRef: boolean) => <Button ref={attachRef ? styleToggle : undefined} size="sm" variant={styleOpen ? 'outline' : 'ghost'} aria-expanded={styleOpen} onClick={() => setStyleOpen(value => !value)}>{t('workflowStylePanel')}</Button>
    const batchSelectionActions = <>
      {page?.nextPageToken && <Button size="sm" variant="ghost" disabled={state.loading} onClick={() => { void actions.more() }}>{t('taskMoreBatches')}</Button>}
      {selectedTargets.length > 0 && <ui.Tooltip portal label={t('workflowDeleteKeyHint')}><Button size="sm" variant="ghost" className="vc-search-batch-delete" disabled={deleting || state.deleting.length > 0} onClick={() => requestDelete(nodes.filter(node => selected.has(node.id)))}><ui.IconTrashOutlineRegular size={14} />{t('workflowDeleteSelected').replace('{count}', String(selectedTargets.length))}</Button></ui.Tooltip>}
    </>
    const compactBatchActions = !wallpaper.value && (hasCollapsibleStacks || page?.nextPageToken || selectedTargets.length > 0 || executionSessions || toolbarHidden) ? <>
      {batchSelectionActions}
      {expandAllButton}
      {executionSessions && <Button ref={pane.toggle} size="sm" variant="outline" aria-expanded={executionOpen} aria-controls={executionOpen ? pane.id : undefined} onClick={() => executionOpen && executionRole === 'root' ? pane.close() : openExecution('root')}>{t('preparationPreviewRoot')}</Button>}
      {renderStyleButton(toolbarHidden)}
    </> : null
    const firstBatchImageId = savedWallpaper.value?.itemIndex?.[0]?.imageVersionId
    const returnToBatchCanvas = () => { setImageFlowSource(''); onNavigate?.({ view: 'canvas', sourceRunId: activeBatch?.runId ?? '' }); setSelected(new Set()); navigated.current = false }
    const taskStatus = wallpaper.value && (!isImageRoute || !!planningNode) ? <TaskStatus control={wallpaper} t={t} matched={currentLane.batch?.matched} target={currentLane.batch?.targetCount} compact={isImageRoute} menuActions={isImageRoute ? [
      { id: 'fit', label: t('workflowFit'), disabled: navigationLoading || imageUnavailable, onSelect: () => imageNavigation.current?.fit() },
      { id: 'style', label: t('workflowStylePanel'), onSelect: () => setStyleOpen(value => !value) },
    ] : []}>{isImageRoute && !navigationLoading && !imageUnavailable && <div className="vc-workflow-history"><StepHistory control={wallpaper} t={t} value={inspected} onChange={stage => { setImageHistory({ source: wallpaper.sourceId, image: imageId, revision: wallpaper.attempt?.revision, stage }); if (stage) requestAnimationFrame(() => imageNavigation.current?.focus(stage)) }} /></div>}{toolbarHidden && batchSelectionActions}{executionSessions && <Button ref={pane.toggle} size="sm" variant="outline" aria-expanded={wallpaper.value?.batchSession ? undefined : executionOpen} aria-controls={!wallpaper.value?.batchSession && executionOpen ? pane.id : undefined} onClick={() => executionOpen && executionRole === 'root' ? pane.close() : openExecution('root')}>{t('preparationPreviewRoot')}</Button>}{toolbarHidden && !isImageRoute && <>{expandAllButton}{renderStyleButton(true)}</>}</TaskStatus> : null
    const imageEmptyTitle = !hasBatchOrLaunch ? t('workflowImageEmptyNoBatchTitle') : imageUnavailable ? t('workflowImageEmptyNotInBatchTitle') : t('workflowImageEmptyNoWallpaperTitle')
    const imageEmptyHint = !hasBatchOrLaunch ? t('workflowImageEmptyNoBatchHint') : imageUnavailable ? t('workflowImageEmptyNotInBatchHint') : t('workflowImageEmptyNoWallpaperHint')
    return <section ref={canvasRef} tabIndex={-1} className="vc-workflow-canvas vc-search-batches" aria-label={t('workflowCanvas')} data-interacting={interacting || undefined} data-route-pending={navigationLoading || undefined} onKeyDown={event => {
      if (isImageRoute) return
      const target = event.target
      if (!(target instanceof Element) || !event.currentTarget.contains(target) || target.closest('input, textarea, select, button, a, [contenteditable="true"], [role="textbox"], [role="dialog"], [role="menu"], .vc-canvas-style-sidebar')) return
      if (event.key === 'Delete' || event.key === 'Backspace') {
        if (event.repeat || deleteTargets || deletingRef.current || !selectedTargets.length) return
        event.preventDefault(); event.stopPropagation(); requestDelete(nodes.filter(node => selected.has(node.id))); return
      }
      if (event.key !== 'ContextMenu' && !(event.shiftKey && event.key === 'F10')) return
      const element = target.closest<HTMLElement>('.react-flow__node') ?? canvasRef.current
      const node = nodes.find(row => row.id === element?.dataset.id) ?? nodes.find(row => selected.has(row.id))
      if (!element || !node) return
      event.preventDefault(); const rect = element.getBoundingClientRect(), ids = selected.has(node.id) ? nodes.filter(row => selected.has(row.id)).map(row => row.id) : [node.id]
      setSelected(new Set(ids)); setContextMenu({ x: rect.left + Math.min(32, rect.width / 2), y: rect.top + 32, ids, origin: element }); if (node.data.batch) setFocused(node.data.batch.runId)
    }}>
      {batchPickerTarget && createPortal(batchPicker, batchPickerTarget)}
      {actionsTarget && !isImageRoute && compactBatchActions && createPortal(compactBatchActions, actionsTarget)}
      {!isImageRoute && <header className="vc-workflow-toolbar" hidden={toolbarHidden} data-level="batch"><div className="vc-workflow-context">{!navigation && <Button size="sm" variant="outline" onClick={returnToBatchCanvas}>{t('wallpaperBatchOverview')}</Button>}{batchHeading}</div><div className="vc-workflow-actions">
        {!isImageRoute && !batchPickerTarget && batchPicker}
        {expandAllButton}
        {!isImageRoute && page?.nextPageToken && <Button size="sm" variant="ghost" disabled={state.loading} onClick={() => { void actions.more() }}>{t('taskMoreBatches')}</Button>}
        {!isImageRoute && context.onWallpaperSearch && !batchPickerTarget && <Button size="sm" variant="primary" disabled={!context.canSearch || context.busy} onClick={() => context.onWallpaperSearch?.(notes)}>{t('workflowNewSearch')}</Button>}
        {!isImageRoute && selectedTargets.length > 0 && <ui.Tooltip portal label={t('workflowDeleteKeyHint')}><Button size="sm" variant="ghost" className="vc-search-batch-delete" disabled={deleting || state.deleting.length > 0} onClick={() => requestDelete(nodes.filter(node => selected.has(node.id)))}><ui.IconTrashOutlineRegular size={14} />{t('workflowDeleteSelected').replace('{count}', String(selectedTargets.length))}</Button></ui.Tooltip>}
        {!wallpaper.value && executionSessions && <Button ref={pane.toggle} size="sm" variant="outline" aria-expanded={executionOpen} aria-controls={executionOpen ? pane.id : undefined} onClick={() => executionOpen && executionRole === 'root' ? pane.close() : openExecution('root')}>{t('preparationPreviewRoot')}</Button>}
        {renderStyleButton(!toolbarHidden)}
        {!isImageRoute && !batchPickerTarget && <ui.Tooltip portal label={t('refresh')}><Button size="sm" variant="ghost" aria-label={t('refresh')} disabled={state.loading || state.deleting.length > 0} onClick={() => { setRefreshKey(value => value + 1); actions.refresh(); void context.launches.refresh() }}><ui.IconRefreshOutlineRegular size={14} /></Button></ui.Tooltip>}
      </div></header>}
      {isImageRoute && actionsTarget ? createPortal(taskStatus, actionsTarget) : taskStatus}
      {wallpaper.error && <div className="vc-notice" role="alert">{t('wallpaperFailed')}<Button size="sm" variant="ghost" onClick={() => { setFocused(activeBatch?.runId ?? ''); actions.refresh() }}>{t('refresh')}</Button></div>}
      {(state.error || openError || launches.error) && <div className="vc-notice" role="alert">{t(openError ? 'taskScopeFailed' : 'taskBatchReadFailed')}{!openError && (state.failure || launches.error) && <code>{state.failure?.stage ?? launches.failure?.stage} {state.failure?.code ?? launches.error}</code>}<Button size="sm" variant="ghost" onClick={() => { setOpenError(false); actions.refresh(); void context.launches.refresh() }}>{t('retry')}</Button></div>}
      <div ref={pane.surface} className="vc-workflow-surface" aria-busy={navigationLoading}><div className="vc-workflow-content" data-level={isImageRoute ? 'image' : 'batch'} aria-hidden={navigationLoading || !wallpaper.value?.batchSession && pane.covered || undefined} {...!wallpaper.value?.batchSession && pane.covered ? { inert: '' } : {}}>
        {imageView && !!planningNode && <ImageNavigator control={wallpaper} batch={activeBatch} t={t} onSelect={() => { setSelected(new Set()); setImageSelected('') }} />}<div className="vc-workflow-stage" data-workflow-node-count={isImageRoute ? (planningNode ? 2 : 0) : nodes.length}>
          <div className="vc-workflow-flow-layer" hidden={!!planningNode || isImageRoute}><ReactFlow<FlowNode, WorkflowEdge> nodes={nodes} edges={edges} nodeTypes={nodeTypes} edgeTypes={edgeTypes} onInit={setInstance} {...(layout.initialViewport ? { defaultViewport: layout.initialViewport } : {})} proOptions={{ hideAttribution: true }} onlyRenderVisibleElements minZoom={0.15} maxZoom={2} panOnDrag={[0, 1]} panActivationKeyCode="Space" selectionKeyCode={['Control', 'Meta', 'Shift']} multiSelectionKeyCode={['Control', 'Meta']} selectionMode={SelectionMode.Partial} nodeDragThreshold={6} nodeClickDistance={6} paneClickDistance={6} zoomOnDoubleClick={false} nodesConnectable={false} edgesReconnectable={false} deleteKeyCode={null}
            onNodesChange={changes => {
              for (const change of changes) if (change.type === 'position' && change.position) layout.move(change.id, change.position)
              for (const change of changes) if (change.type === 'dimensions' && change.dimensions) layout.measure(change.id, change.dimensions)
              const selections = changes.filter(change => change.type === 'select')
              if (selections.length) setSelected(current => { const next = new Set(current); for (const change of selections) { if (change.selected) next.add(change.id); else next.delete(change.id) } return next })
            }}
            onNodeClick={(event, node) => { if (node.data.batch) setFocused(node.data.batch.runId); if (!(event.target instanceof Element) || !event.target.closest('button, input, textarea, a, select, [contenteditable="true"]')) { if (node.data.image) node.data.wallpaper.page(node.data.image.index); if (!event.ctrlKey && !event.metaKey && !event.shiftKey) setSelected(new Set([node.id])); canvasRef.current?.focus({ preventScroll: true }) } }} onNodeDoubleClick={(event, node) => { if (!(event.target instanceof Element) || !event.target.closest('button, input, textarea, a, select')) fit(node.data.laneId) }} onPaneClick={() => { setSelected(new Set()); setContextMenu(null) }}
            onNodeContextMenu={(event, node) => openMenu(event, [node])} onSelectionContextMenu={openMenu}
            onSelectionStart={() => { setContextMenu(null); navigated.current = true; setInteracting(true) }} onSelectionEnd={() => { setInteracting(false); canvasRef.current?.focus({ preventScroll: true }) }} onSelectionDragStart={() => { setContextMenu(null); navigated.current = true; setInteracting(true) }} onSelectionDragStop={() => { setInteracting(false); layout.reconcile(instance?.getViewport()); canvasRef.current?.focus({ preventScroll: true }) }}
            onNodeDragStart={() => { setContextMenu(null); navigated.current = true; setInteracting(true) }} onNodeDragStop={() => { setInteracting(false); layout.reconcile(instance?.getViewport()); canvasRef.current?.focus({ preventScroll: true }) }} onMoveStart={event => { setInteracting(true); if (event) { setContextMenu(null); navigated.current = true } }} onMoveEnd={(event, at) => { setInteracting(false); if (event || navigated.current) layout.save(at) }}
            ariaLabelConfig={{ 'node.a11yDescription.default': t('workflowHelp'), 'node.a11yDescription.keyboardDisabled': t('workflowHelp'), 'edge.a11yDescription.default': t('workflowAutomatic'), 'handle.ariaLabel': t('workflowAutomatic'), 'minimap.ariaLabel': t('workflowMinimap') }}>
            <Background gap={24} size={1} /><MiniMap pannable zoomable nodeClassName="vc-workflow-minimap-node" />
            <Navigation t={t} fit={() => fit()} focus={focusBatch} navigate={() => { navigated.current = true }} {...(!isImageRoute ? { arrange: arrangeNodes } : {})} />
          </ReactFlow></div>
          {planningNode && <div className="vc-workflow-flow-layer"><ImageFlow key={wallpaper.sourceId} base={planningNode.data} inspected={inspected} selected={imageSelected} onSelect={setImageSelected} navigationRef={imageNavigation} /></div>}
          {isImageRoute && !planningNode && !navigationLoading && <div className="vc-image-flow-empty" role={imageUnavailable ? 'alert' : 'status'}>
            <div className="vc-image-flow-empty-card">
              <span className="vc-image-flow-empty-icon" aria-hidden="true"><ui.IconInspectOutlineRegular size={22} /></span>
              <h3>{imageEmptyTitle}</h3>
              <p>{imageEmptyHint}</p>
              <div className="vc-image-flow-empty-actions">
                <Button size="sm" variant="outline" onClick={returnToBatchCanvas}>{t('workflowBackToBatchCanvas')}</Button>
                {!hasBatchOrLaunch && context.onWallpaperSearch && context.canSearch && <Button size="sm" variant="primary" disabled={context.busy} onClick={() => context.onWallpaperSearch?.(notes)}>{t('workflowNewSearch')}</Button>}
                {hasBatchOrLaunch && imageUnavailable && firstBatchImageId && activeBatch && <Button size="sm" variant="primary" onClick={() => onNavigate?.({ view: 'image', sourceRunId: activeBatch.runId, runId: navigation?.runId, imageVersionId: firstBatchImageId })}>{t('workflowImageFirst')}</Button>}
                {hasBatchOrLaunch && !imageUnavailable && activeBatch && wallpaper.enabled && !wallpaper.value && <Button size="sm" variant="primary" disabled={wallpaper.busy} onClick={wallpaper.openSettings}>{t('wallpaperStartBatch')}</Button>}
              </div>
            </div>
          </div>}
          {(!isImageRoute || !!planningNode) && <div className="vc-workflow-help"><span>{t('workflowHelp')}</span></div>}
      </div><StyleSidebar open={styleOpen} style={context.style} actions={context.profileActions} t={t} notes={notes} onNotes={editNotes} onClose={closeStyle} onProfile={() => { closeStyle(); context.onProfile() }} onReferences={context.onReferences} onSearch={value => context.onSearch(value)} /></div><Execution.Pane pane={pane} sessions={executionSessions} control={wallpaper} t={t} liveConversation={context.liveConversation} batchSidebar={context.batchSidebar} renderFactorySlot={context.renderFactorySlot} />{navigationLoading && <div className="vc-canvas-loading" role="status" aria-label={t('wallpaperLoadingImage')}><StateDot state="ongoing" size={18} /></div>}</div>
      {!notesSaved && <p className="vc-notice" role="status">{t('workflowNotesUnsaved')}</p>}
      <ui.Menu listClassName="vc-menu" open={!!contextMenu && menuNodes.length > 0} anchor={null} portal autoFocus contextual returnFocus={() => contextMenu?.origin?.isConnected ? contextMenu.origin : null} anchorPoint={contextMenu ?? undefined} items={menuEntries} onClose={() => setContextMenu(null)} onSelect={id => { const action = menuActions.get(id); setContextMenu(null); action?.() }} />
      <WallpaperDialogs control={wallpaper} t={t} liveConversation={context.liveConversation} renderFactorySlot={context.renderFactorySlot} />
      {notice && <ui.Toast key={notice.id} text={t(notice.success ? 'taskBatchDeleted' : 'taskBatchDeleteFailed')} {...(notice.success ? { tone: 'success' as const } : {})} onDone={() => setNotice(null)} />}
      <Modal open={!!deleteTargets} onClose={closeDelete} title={t('workflowDeleteTitle')} closeLabel={t('close')} className="vc-dialog vc-delete-modal"
        footer={<div className="vc-flow-node-actions"><Button variant="outline" onClick={closeDelete}>{t(deleting ? 'close' : 'cancel')}</Button><Button variant="outline" className="vc-search-batch-delete" disabled={deleting || !deleteTargets?.length} onClick={() => { void confirmDelete() }}>{deleting ? <StateDot state="ongoing" /> : <ui.IconTrashOutlineRegular size={16} />}{t(deleting ? 'workflowDeleting' : deleteErrors.length ? 'retry' : deleteTargets?.some(item => item.active) ? 'workflowDeleteStoppingConfirm' : 'workflowDeleteConfirm')}</Button></div>}>
        <p>{t('workflowDeleteCount').replace('{count}', String(deleteTargets?.length ?? 0))}</p><p>{t('workflowDeleteScope')}</p><p>{t('workflowDeletePreserve')}</p><p>{t('workflowDeleteStopHint')}</p>
        <ul>{deleteTargets?.map(item => <li key={`${item.target.kind}:${item.target.id}`}>{item.label}{item.active && <Tag tone="warning">{t('workflowDeleteActive')}</Tag>}</li>)}</ul>
        {(deleting || deleteProgress.completed > 0) && <p role="status" aria-live="polite">{t('workflowDeleteProgress').replace('{completed}', String(deleteProgress.completed)).replace('{total}', String(deleteProgress.total))}</p>}
        {deleting && <p className="vc-muted" role="status">{t('workflowDeleteWaiting')}</p>}
        {deleteErrors.length > 0 && <div className="vc-notice" role="alert"><p>{t('workflowDeleteFailed')}</p><ul>{deleteErrors.map((item, index) => <li key={index}>{item.label} <code>{item.code}</code></li>)}</ul></div>}
      </Modal>
      <ImageGallery images={previewBatch?.images.flatMap(image => { const path = resource(image.previewPath); return path ? [{ id: image.imageVersionId, path, name: image.name }] : [] }) ?? []} selectedId={preview?.imageId ?? null} onSelect={imageId => { if (preview) setPreview({ ...preview, imageId }) }} onClose={() => setPreview(null)} t={t} />
    </section>
  }
  return function AutomaticWorkflowCanvas(props: AutomaticWorkflowProps) { return <Canvas key={props.styleId} {...props} /> }
}
