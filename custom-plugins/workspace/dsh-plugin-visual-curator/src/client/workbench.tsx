import { createImageStorageDialog } from './image-storage.tsx'
import { createDirectCropPage, type DirectCropInvoke } from './direct-crop.tsx'
import { directCropVisible, directCropWorkspaceKey } from './workspace-mode.ts'
import { isMatchingRule } from '../shared/reference-semantics.ts'
import { createImageGallery } from './image-gallery.tsx'
import { createReferenceStateHook } from './reference-state.ts'
import { analysisRoleCounts, selectAnalysisReferences, type ReferenceState } from '../shared/reference-state.ts'
/** @jsxRuntime classic */
/** @jsx React.createElement */
/** @jsxFrag React.Fragment */
/** Image preparation workspace composed with the Host's React and DSH primitives. */
import type { PropsRenderFactories } from '@deepseek-ai/dsh-client-ui-slots'
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { CuratorSnapshot, ConfigurationView, StyleView } from './contract.ts'
import type { ClientState, CuratorStore } from './store.ts'
import { workflowSourceRunId, type ExecutionNavigation, type WorkflowLocation } from './workbench-navigation.ts'
import { safeResourcePath } from './store.ts'
import { importPickedReferences, type ImportRow } from './local-import.ts'
import { archiveCollections, dimensions, filterReferences, resultId } from './workbench-actions.ts'
import { createStyleProfileDialog } from './style-profile-dialog.tsx'
import { createGallerySettings } from './gallery-settings.tsx'
import { createGalleryReferenceDialog } from './gallery-reference-dialog.tsx'
import type { WorkbenchText } from './workbench-locale.ts'
import type { WallpaperLiveConversation } from './wallpaper-live-conversation.ts'
import type { WallpaperBatchSidebar } from './wallpaper-batch-sidebar.tsx'
import { createSearchBatchResults, createSearchBatchSkeleton } from './search-batch-results.tsx'
import type { SearchBatchesState, SearchBatchesStore } from './search-batches-store.ts'
import { galleryTaskActive, galleryTaskRecoverable, galleryTaskProgress, type GalleryTaskView } from '../shared/gallery-task.ts'
import { createGalleryTaskStatus, createGalleryTaskRecovery } from './gallery-task-status.tsx'
import type { DatasetClientState, DatasetStore } from './dataset-store.ts'
import { createDatasetProgress, datasetNotice } from './dataset-progress.tsx'
import { createDatasetWorkspace } from './dataset-workspace.tsx'
import { createGalleryMedia } from './gallery-media.tsx'
import { createReferencePreview } from './reference-preview.tsx'
import { createReferenceEditor } from './reference-edit.tsx'
import { createReferenceVirtualGrid } from './reference-virtual-grid.ts'
import { createTaskReferenceDialog } from './task-reference-dialog.tsx'
import { createServerReferenceDialog } from './server-reference-dialog.tsx'
import { analysisActive } from '../shared/analysis-process.ts'
import { analysisPhaseLabel, createAnalysisDialog } from './analysis-dialog.tsx'
import { createTaskDialog } from './task-dialog.tsx'
import { createSearchLaunchUI } from './search-launch-dialog.tsx'
import type { SearchLaunchState, SearchLaunchStore } from './search-launch-store.ts'
import type { ScheduledPipelineProgressState } from './scheduled-pipeline-progress.ts'
import { createSelectField } from './select-field.tsx'
import { defaultImageModel, imageModelsForRoute, imageOptionsSchema, imageRouteReady, type ImageOptions } from './image-sources.ts'
import { createCanvasTaskDialog } from './canvas-task-dialog.tsx'
import { createTaskHistory, createTaskResultsSkeleton } from './task-history.tsx'
import { createWorkflowNavigation } from './workflow-navigation.tsx'
import { createWorkbenchSelector } from './workbench-state.ts'
import { curatorArtworkUrl } from './artwork.ts'
import { managedVision, visionModelKey, type VisionModelState } from './vision-models.ts'

const referenceEmptyArtwork = curatorArtworkUrl('reference-collection-empty-v1.webp')
const analysisScopeArtwork = curatorArtworkUrl('analysis-scope-v1.webp')
const analysisAnimation = curatorArtworkUrl('analysis-status-animation-v2.webp')
const analysisPoster = curatorArtworkUrl('analysis-status-poster-v2.webp')
const profileTabHighlight = curatorArtworkUrl('profile-dimension-highlight-v1.webp')

/** Narrow callbacks and an injected read hook keep Cordis outside the component tree. */
export interface WorkbenchProps extends PropsRenderFactories {
  useWorkbench<T>(select: (state: ClientState) => T): T
  useVisionModels<T>(select: (state: VisionModelState) => T): T
  useDatasets<T>(select: (state: DatasetClientState) => T): T
  useLaunches<T>(select: (state: SearchLaunchState) => T): T
  useSearchBatches?<T>(select: (state: SearchBatchesState) => T): T
  useScheduledPipeline?<T>(select: (state: ScheduledPipelineProgressState) => T): T
  t: WorkbenchText
  welcomeImage: string
  logoImage: string
  actions: Pick<CuratorStore, 'selectWorkspace' | 'openSession' | 'closeSession' | 'openTask' | 'prepareTask' | 'execute' | 'reload' | 'getSnapshot' | 'selectStyle' | 'selectRun' | 'loadMoreImages' | 'loadRun' | 'loadReferences' | 'startGalleryReferences' | 'resumeGalleryReferences' | 'stopGalleryReferences' | 'startAnalysis' | 'referenceState' | 'stopAnalysis' | 'pauseAnalysis' | 'resumeAnalysis' | 'openAnalysis' | 'closeAnalysis' | 'refreshAnalysisDetail' | 'loadAnalysisInput' | 'saveConfiguration' | 'reconcileProfile'> & {
    directCrop?: DirectCropInvoke
    directScope?(): string
    directView?(active: boolean): void
    wallpaper?: import('./wallpaper-canvas.tsx').WallpaperInvoke
    liveConversation?: WallpaperLiveConversation
    batchSidebar?: WallpaperBatchSidebar | undefined
    datasets: Pick<DatasetStore, 'start' | 'refresh' | 'loadMore' | 'filter' | 'open' | 'moreSamples' | 'filterSamples' | 'closeDetail' | 'dismiss' | 'remove'>
    batches?: Pick<SearchBatchesStore, 'watch' | 'select' | 'refresh' | 'more' | 'moreImages' | 'remove' | 'removeWorkflow' | 'detail'>
    launches: Pick<SearchLaunchStore, 'start' | 'retry' | 'stop' | 'forget' | 'refresh' | 'loadOptions' | 'loadDatasets' | 'openSession'>
    publish(style: StyleView): Promise<string>
    saveCredential(ref: string, value: string): Promise<void>
    imageOptions(): Promise<unknown>
    loadVisionModels(): Promise<void>
    reloadVisionModels(): void
    openModelSettings(): void
    pickLocalReferences(kind: 'file' | 'folder' | 'folders' | 'references', signal: AbortSignal, title?: string): Promise<unknown>
    listLocalReferences(path: string, kind: 'file' | 'folder', signal: AbortSignal): Promise<unknown>
    galleryRead(operation: string, args: import('./contract.ts').ActionArgs, signal: AbortSignal, options?: { refresh?: boolean }): Promise<unknown>
    readTaskReferences(args: import('./contract.ts').ActionArgs, signal: AbortSignal): Promise<unknown>
    serverReference(operation: 'server-reference-list' | 'server-reference-import', args: import('./contract.ts').ActionArgs, signal: AbortSignal): Promise<unknown>
  }
}

/** Create stable components once per module factory, sharing the shell's React instance.
 * @param React Shell React runtime. @param ui Existing DSH primitive library. @param loadPreview Profile-owned preview loading when the page is split from its entry. @returns Slot-ready workspace component.
 */
export function createWorkbench(React: typeof import('react'), ui: typeof import('@deepseek-ai/dsh-client-ui-primitives'), loadPreview?: typeof import('./preview-loader.ts').sharedPreviewLoader.load) {
  const DirectCropPage = createDirectCropPage(React, ui), ImageStorageDialog = createImageStorageDialog(React, ui)
  const CanvasTaskDialog = createCanvasTaskDialog(React, ui)
  const { Button, Input, TextArea, Tag, Pill, StateDot, Modal, Menu, SegmentedTabs, DisclosureRow, AnimatedCollapse, Checkbox } = ui
  const id = () => crypto.randomUUID()
  const lines = (value: string) => value.split('\n').map(line => line.trim()).filter(Boolean)
  const resource = (path: string) => { const safe = safeResourcePath(path); return safe ? new URL(safe.slice(1), document.baseURI).href : '' }
  const GallerySettings = createGallerySettings(React, ui)
  const GalleryTaskStatus = createGalleryTaskStatus(React, ui)
  const GalleryTaskRecovery = createGalleryTaskRecovery(React, ui)
  const DatasetProgress = createDatasetProgress(React, ui)
  const DatasetWorkspace = createDatasetWorkspace(React, ui)
  function DatasetBackground({ useDatasets, style, actions, t, onOpen, onView }: Pick<WorkbenchProps, 'useDatasets' | 'actions' | 't'> & { style: StyleView; onOpen(): void; onView(): void }) {
    const state = useDatasets(value => value), notice = datasetNotice(state, style.styleId)
    return <DatasetProgress {...notice} t={t} readError={state.error} onRefresh={() => { void actions.datasets.refresh() }} onOpen={onOpen} onView={onView} onRetry={() => { if (notice.submission) void actions.datasets.start({ id: notice.submission.profileId, styleId: style.styleId, sampleScope: notice.submission.sampleScope }) }} onDismiss={() => { if (notice.entry) actions.datasets.dismiss(notice.entry.id) }} />
  }
  const ReferencePreview = createReferencePreview(React, ui, loadPreview), ImageGallery = createImageGallery(React, ui), ReferenceEditor = createReferenceEditor(React, ui)
  const TaskReferenceDialog = createTaskReferenceDialog(React, ui)
  const ServerReferenceDialog = createServerReferenceDialog(React, ui)
  const { GalleryLoadMore, GallerySkeleton } = createGalleryMedia(React, ui)
  const AnalysisDialog = createAnalysisDialog(React, ui)
  function AnalysisDialogRegion({ useWorkbench, actions, t, renderFactorySlot, onReanalyze }: Pick<WorkbenchProps, 'useWorkbench' | 'actions' | 't' | 'renderFactorySlot'> & { onReanalyze(styleId: string): void }) {
    const state = useWorkbench(value => value)
    const styleId = state.analysisDetail?.task.styleId ?? state.analysisTasks.find(task => task.runId === state.analysisRunId)?.styleId
    const style = state.snapshot?.styles.find(item => item.styleId === styleId && !item.archived)
    const reanalysisDisabled = !style?.referenceIds.length || !state.snapshot?.configuration.visionConfigured || state.pending.includes(`analysis:${styleId}`) || state.analysisTasks.some(task => task.styleId === styleId && (analysisActive(task.status) || ['paused', 'interrupted'].includes(task.status))) || state.galleryTasks.some(task => task.styleId === styleId && galleryTaskActive(task.status))
    return <AnalysisDialog state={state} t={t} renderFactorySlot={renderFactorySlot} onReadInput={requestId => void actions.loadAnalysisInput(requestId)} onClose={actions.closeAnalysis} onStop={runId => void actions.stopAnalysis(runId)} onPause={runId => void actions.pauseAnalysis(runId)} onResume={runId => void actions.resumeAnalysis(runId)} onReanalyze={onReanalyze} reanalysisDisabled={reanalysisDisabled} onRetry={() => void actions.refreshAnalysisDetail()} />
  }
  const TaskHistory = createTaskHistory(React, ui), TaskResultsSkeleton = createTaskResultsSkeleton(React)
  const WorkflowNavigation = createWorkflowNavigation(React, ui)
  const SearchBatchResults = createSearchBatchResults(React, ui), BatchSkeleton = createSearchBatchSkeleton(React)
  const TaskDialog = createTaskDialog(React, ui)
  const SearchLaunch = createSearchLaunchUI(React, ui)

  const SelectField = createSelectField(React, ui)

  function CreateCollection({ name, onName, onSubmit, busy, error, t }: { name: string; onName(value: string): void; onSubmit(): void; busy: boolean; error: string; t: WorkbenchText }) {
    return <form className="vc-create-form" aria-busy={busy || undefined} onSubmit={event => { event.preventDefault(); if (!busy && name.trim()) onSubmit() }}>
      <label>{t('name')}<Input required data-modal-autofocus placeholder={t('nameHint')} value={name} disabled={busy} onChange={event => onName(event.target.value)} /></label>
      <p>{t('collectionHint')}</p>
      {error && <p role="alert">{error}</p>}
      <Button variant="primary" className="vc-primary-action" type="submit" aria-busy={busy || undefined} disabled={!name.trim() || busy}>{busy ? <StateDot state="ongoing" /> : <ui.IconPlusOutlineRegular size={16} />}<span role={busy ? 'status' : undefined}>{t(busy ? 'creatingCollection' : 'createCollectionAction')}</span></Button>
    </form>
  }

  function Configuration({ config, actions, t, report, styles, selectedStyleId, openWorkbench, initialPanel, saving, saveError, useVisionModels }: { config: ConfigurationView; actions: WorkbenchProps['actions']; t: WorkbenchText; report(work: () => Promise<unknown>): void; styles: StyleView[]; selectedStyleId: string; openWorkbench(styleId: string): void; initialPanel: 'vision' | 'source' | 'image'; saving: boolean; saveError: ClientState['configError']; useVisionModels: WorkbenchProps['useVisionModels'] }) {
    const [vision, setVision] = React.useState(config.vision)
    const catalog = useVisionModels(state => state)
    const selectedKey = visionModelKey({ provider: vision.provider ?? '', id: vision.model })
    const selectedModel = catalog.value?.models.find(model => visionModelKey(model) === selectedKey)
    const savedModelAvailable = catalog.status === 'ready' && config.vision.backend === 'native' && catalog.value?.models.some(model => model.provider === config.vision.provider && model.id === config.vision.model)
    const [source, setSource] = React.useState(config.source)
    const [requestTimeoutMs, setRequestTimeoutMs] = React.useState(config.limits.requestTimeoutMs)
    const [maxRetryAttempts, setMaxRetryAttempts] = React.useState(config.limits.maxRetryAttempts)
    const [deadlineMs, setDeadlineMs] = React.useState(config.limits.deadlineMs)
    const [screening, setScreening] = React.useState(config.searchScreening)
    const [sourceKey, setSourceKey] = React.useState('')
    const [panel, setPanel] = React.useState<'vision' | 'source' | 'image'>(initialPanel)
    const [imageRoute, setImageRoute] = React.useState(config.wallpaperImage)
    const [imageOptions, setImageOptions] = React.useState<ImageOptions | null>(null)
    const [imageError, setImageError] = React.useState('')
    const [newKeyLabel, setNewKeyLabel] = React.useState(''), [newKeyValue, setNewKeyValue] = React.useState('')
    const [replaceKeyId, setReplaceKeyId] = React.useState(''), [replaceKeyValue, setReplaceKeyValue] = React.useState('')
    const [keyDialog, setKeyDialog] = React.useState<'add' | 'replace' | null>(null), [keySaving, setKeySaving] = React.useState(false)
    const [connectionOpen, setConnectionOpen] = React.useState(false), [advancedOpen, setAdvancedOpen] = React.useState(false)
    const settingsId = React.useId()
    React.useEffect(() => { if (panel === 'vision' && catalog.status === 'idle') void actions.loadVisionModels() }, [panel, catalog.status, actions])
    React.useEffect(() => { if (panel !== 'image') return; let active = true; void actions.imageOptions().then(value => { if (active) { setImageOptions(imageOptionsSchema.parse(value)); setImageError('') } }).catch(() => { if (active) setImageError(t('imageGenerationLoadError')) }); return () => { active = false } }, [panel, config.revision, actions, t])
    React.useEffect(() => { setSource(config.source); setScreening(config.searchScreening); setImageRoute(config.wallpaperImage) }, [config.revision])
    const saveImageConfig = async (imageSources?: { apiKeys: { id: string; label: string; credentialRef: string }[] }, wallpaperImage = imageRoute, secret?: { ref: string; value: string }): Promise<boolean> => {
      setImageError('')
      try {
        await actions.saveConfiguration({ revision: config.revision, source: {}, vision: {}, limits: {}, ...(imageSources ? { imageSources } : {}), wallpaperImage }, secret ? () => actions.saveCredential(secret.ref, secret.value) : undefined)
        const updated = actions.getSnapshot().snapshot?.configuration
        if (updated) setImageRoute(updated.wallpaperImage)
        try { setImageOptions(imageOptionsSchema.parse(await actions.imageOptions())) }
        catch { setImageError(t('imageGenerationLoadError')) }
        return true
      } catch (error) { setImageError(t('imageGenerationSaveError')); return false }
    }
    const addImageKey = async () => {
      if (!newKeyLabel.trim() || !newKeyValue.trim()) return
      setKeySaving(true)
      const id = crypto.randomUUID(), credentialRef = `VISUAL_CURATOR_IMAGE_${id.replaceAll('-', '_')}`
      if (await saveImageConfig({ apiKeys: [...config.imageSources.apiKeys.map(({ configured: _configured, ...profile }) => profile), { id, label: newKeyLabel.trim(), credentialRef }] }, config.wallpaperImage, { ref: credentialRef, value: newKeyValue.trim() })) {
        setNewKeyLabel(''); setNewKeyValue('')
        setKeyDialog(null)
        try {
          const options = imageOptionsSchema.parse(await actions.imageOptions())
          setImageOptions(options)
          const route = { imageProvider: 'visual-curator-openai', imageSourceId: id }
          setImageRoute({ ...route, imageModel: defaultImageModel(options, route) })
        } catch { setImageError(t('imageGenerationLoadError')) }
      }
      setKeySaving(false)
    }
    const replaceImageKey = async () => {
      const profile = config.imageSources.apiKeys.find(item => item.id === replaceKeyId)
      if (!profile || !replaceKeyValue.trim()) return
      setImageError('')
      setKeySaving(true)
      try { await actions.saveCredential(profile.credentialRef, replaceKeyValue.trim()); await actions.reload(); setImageOptions(imageOptionsSchema.parse(await actions.imageOptions())); setReplaceKeyValue(''); setKeyDialog(null) }
      catch (error) { setImageError(t('imageGenerationSaveError')) }
      finally { setKeySaving(false) }
    }
    const save = async (kind: 'vision' | 'source' = 'vision') => {
      try {
        if (kind === 'vision' && (catalog.status !== 'ready' || !catalog.value || !selectedModel)) return
        await actions.saveConfiguration({ revision: config.revision, vision: kind === 'vision' ? { ...managedVision(vision, selectedKey, catalog.value!) } : {}, source: kind === 'source' ? { ...source } : {}, limits: kind === 'vision' ? { requestTimeoutMs, maxRetryAttempts, deadlineMs } : {}, ...(kind === 'vision' && screening ? { searchScreening: { candidatePoolSize: screening.candidatePoolSize, batchSize: screening.batchSize, maxScreeningImageEdge: screening.maxScreeningImageEdge, ...(screening.enabled === undefined ? {} : { enabled: screening.enabled }) } } : {}) }, async () => {
          if (kind === 'source' && sourceKey) { await actions.saveCredential(source.credentialRef, sourceKey); setSourceKey('') }
        })
        const saved = actions.getSnapshot().snapshot?.configuration; if (saved) { setVision(saved.vision); setSource(saved.source) }; if (kind === 'source') setAdvancedOpen(false)
      } catch (error) { /* 保存失败由共享配置状态显示，导航和其他任务继续可用。 */ }
    }
    const closeKeyDialog = () => { if (!keySaving && !saving) { setKeyDialog(null); setNewKeyValue(''); setReplaceKeyValue(''); setImageError('') } }
    return <><form className="vc-settings" data-panel={panel} onSubmit={event => { event.preventDefault(); if (panel === 'vision') void save() }}>
      <SegmentedTabs className="vc-settings-tabs" label={t('settings')} value={panel} onChange={setPanel} items={[
        { value: 'vision', label: <span className="vc-settings-tab-label"><ui.IconSparkleRegular size={16} />{t('vision')}<StateDot state={savedModelAvailable ? 'done' : 'idle'} /></span>, id: `${settingsId}-vision-tab`, panelId: `${settingsId}-vision` },
        { value: 'source', label: <span className="vc-settings-tab-label"><ui.IconFolderOpenOutlineRegular size={16} />{t('gallery')}<StateDot state={config.sourceConfigured ? 'done' : 'idle'} /></span>, id: `${settingsId}-source-tab`, panelId: `${settingsId}-source` },
        { value: 'image', label: <span className="vc-settings-tab-label"><ui.IconSparkleRegular size={16} />{t('imageGenerationSource')}<StateDot state={config.wallpaperImage.imageProvider === 'autoflow-codex' || config.imageSources.apiKeys.some(item => item.id === config.wallpaperImage.imageSourceId && item.configured) ? 'done' : 'idle'} /></span>, id: `${settingsId}-image-tab`, panelId: `${settingsId}-image` },
      ]} />
      {(['vision', 'source', 'image'] as const).map(value => <div key={value} id={`${settingsId}-${value}`} role="tabpanel" aria-labelledby={`${settingsId}-${value}-tab`} hidden={panel !== value}>{panel === value && <fieldset data-panel={value} className="vc-settings-panel vc-stack" disabled={saving}>
      {value === 'vision' ? <>
        <div className="vc-settings-heading"><div><h3>{t('vision')}</h3><p>{t('managedModelsHint')}</p></div><Tag tone={savedModelAvailable ? 'success' : 'neutral'}>{t(savedModelAvailable ? 'configured' : 'unconfigured')}</Tag></div>
        <label>{t('configuredModel')}<SelectField matchAnchorWidth label={t('configuredModel')} value={selectedKey} disabled={catalog.status !== 'ready' || !catalog.value?.models.length} options={(catalog.value?.models ?? []).map(model => ({ value: visionModelKey(model), label: `${model.name} · ${model.providerName}` }))} onChange={key => { const model = catalog.value?.models.find(item => visionModelKey(item) === key); if (model) setVision({ ...vision, backend: 'native', provider: model.provider, model: model.id }) }} /></label>
        <div className="vc-model-connection"><small role="status">{catalog.status === 'loading' ? <StateDot state="ongoing" /> : catalog.status === 'error' ? t('modelsLoadError') : !catalog.value?.models.length ? t('modelsEmpty') : vision.model && !selectedModel ? t('modelUnavailable') : catalog.value.unavailable.length > 0 ? t('modelsPartial') : t('managedModelsShared')}</small><div className="vc-dataset-actions"><Button variant="ghost" disabled={catalog.status === 'loading'} onClick={actions.reloadVisionModels}>{t('refresh')}</Button><Button variant="outline" onClick={actions.openModelSettings}>{t('manageModels')}<ui.IconChevronRightOutlineRegular size={12} /></Button></div></div>
        <DisclosureRow className="vc-settings-advanced" icon={<ui.IconChevronDownOutlineRegular size={14} />} title={t('visionOptions')} open={connectionOpen} expandable expandOnRowClick onToggle={() => setConnectionOpen(value => !value)}><div className="vc-settings-fields">
          <label>{t('requestTimeout')}<Input required type="number" min={1} step={1} value={requestTimeoutMs / 1000} onChange={event => setRequestTimeoutMs(Number(event.target.value) * 1000)} /></label>
          <label>{t('maxRetryAttempts')}<Input required type="number" min={0} max={5} step={1} value={maxRetryAttempts} onChange={event => setMaxRetryAttempts(Number(event.target.value))} /></label>
          <label>{t('analysisDeadline')}<Input required type="number" min={1} step={1} value={deadlineMs / 60_000} onChange={event => setDeadlineMs(Number(event.target.value) * 60_000)} /></label>
          {screening && <>
            <Checkbox label={t('searchScreeningEnabled')} checked={screening.enabled !== false} onChange={enabled => setScreening({ ...screening, enabled })} />
            <label>{t('searchScreeningPool')}<SelectField label={t('searchScreeningPool')} disabled={screening.enabled === false} value={String(screening.candidatePoolSize)} options={[{ value: '50', label: '50' }, { value: '100', label: '100' }]} onChange={value => { if (value === '50' || value === '100') setScreening({ ...screening, candidatePoolSize: value === '50' ? 50 : 100 }) }} /></label>
            <label>{t('searchScreeningBatch')}<Input required type="number" min={1} max={16} step={1} disabled={screening.enabled === false} value={screening.batchSize} onChange={event => setScreening({ ...screening, batchSize: Number(event.target.value) })} /></label>
            <label>{t('searchScreeningEdge')}<Input required type="number" min={128} max={1024} step={1} disabled={screening.enabled === false} value={screening.maxScreeningImageEdge} onChange={event => setScreening({ ...screening, maxScreeningImageEdge: Number(event.target.value) })} /></label>
            <p>{t(screening.enabled === false ? 'searchScreeningDisabledHint' : 'searchScreeningHint')}</p>
          </>}
          <label>{t('modelContextWindow')}<Input readOnly value={selectedModel?.contextWindow?.toLocaleString() ?? t('providerDefault')} /></label>
          <label>{t('modelOutputDefault')}<Input readOnly value={selectedModel?.maxOutputTokens?.toLocaleString() ?? t('providerDefault')} /></label>
          <p>{t('requestLimitsHint')}</p>
        </div></DisclosureRow>
      </> : value === 'source' ? <>
        <GallerySettings config={{ ...config, source }} actions={actions} t={t} styles={styles} selectedStyleId={selectedStyleId} openWorkbench={openWorkbench} openAdvanced={() => setAdvancedOpen(true)} saveSource={async next => {
          await actions.saveConfiguration({ revision: config.revision, source: { ...next }, vision: {}, limits: {} })
          setSource(actions.getSnapshot().snapshot?.configuration.source ?? next)
        }} />

      </> : <>
        <div className="vc-image-settings-grid">
          <section className="vc-settings-card" aria-labelledby={`${settingsId}-image-heading`}>
            <div className="vc-settings-heading"><div><h3 id={`${settingsId}-image-heading`}>{t('imageGenerationDefaultTitle')}</h3><p>{t('imageGenerationHint')}</p></div></div>
            <div className="vc-image-route-fields">
              <label>{t('imageGenerationSource')}<SelectField matchAnchorWidth label={t('imageGenerationSource')} value={imageRoute.imageProvider} options={(imageOptions?.providers ?? []).map(provider => ({ value: provider.id, label: provider.name }))} disabled={!imageOptions} onChange={imageProvider => setImageRoute({ imageProvider, imageSourceId: '', imageModel: '' })} /></label>
              <label>{t(imageRoute.imageProvider === 'visual-curator-openai' ? 'imageGenerationApiKey' : 'imageGenerationCodexAccount')}<SelectField matchAnchorWidth label={t('imageGenerationAccount')} value={imageRoute.imageSourceId} options={[...(imageRoute.imageProvider === 'autoflow-codex' ? [{ value: '', label: t('imageGenerationAutomaticAccount') }] : []), ...(imageOptions?.providers.find(provider => provider.id === imageRoute.imageProvider)?.sources ?? []).map(source => ({ value: source.id, label: `${source.name}${!source.available ? ` · ${t('unconfigured')}` : source.modelError ? ` · ${t('modelsLoadError')}` : ''}` }))]} disabled={!imageOptions} onChange={imageSourceId => { const route = { imageProvider: imageRoute.imageProvider, imageSourceId }; setImageRoute({ ...route, imageModel: defaultImageModel(imageOptions, route) }) }} /></label>
              <label className="vc-image-model-field">{t('wallpaperImageModel')}<SelectField matchAnchorWidth label={t('wallpaperImageModel')} value={imageRoute.imageModel} options={[{ value: '', label: t('wallpaperAutomaticModel') }, ...imageModelsForRoute(imageOptions, imageRoute).map(model => ({ value: model.id, label: model.name }))]} disabled={!imageOptions} onChange={imageModel => setImageRoute({ ...imageRoute, imageModel })} /></label>
            </div>
            {imageError && !keyDialog && <p className="vc-notice" role="alert">{imageError}</p>}
            <div className="vc-settings-card-footer"><Button type="button" variant="primary" disabled={saving || !imageRouteReady(imageOptions, imageRoute)} aria-busy={saving} onClick={() => { void saveImageConfig() }}>{saving && <StateDot state="ongoing" />}{t('imageGenerationSaveDefault')}</Button></div>
          </section>
          <section className="vc-settings-card vc-image-keys" aria-labelledby={`${settingsId}-keys-heading`}>
            <div className="vc-settings-heading"><div><h3 id={`${settingsId}-keys-heading`}>{t('imageGenerationKeys')}</h3><p>{t('imageGenerationKeysHint')}</p></div></div>
            {config.imageSources.apiKeys.length ? <div className="vc-image-key-list">{config.imageSources.apiKeys.map(profile => <div className="vc-image-key-row" key={profile.id}><div><span>{profile.label}</span><Tag tone={profile.configured ? 'success' : 'neutral'}>{t(profile.configured ? 'keySaved' : 'keyMissing')}</Tag></div><Button type="button" size="sm" variant="ghost" onClick={() => { setReplaceKeyId(profile.id); setReplaceKeyValue(''); setImageError(''); setKeyDialog('replace') }}>{t('imageGenerationEditKey')}</Button></div>)}</div> : <p className="vc-image-keys-empty">{t('imageGenerationKeysEmpty')}</p>}
            <div className="vc-settings-card-footer"><Button type="button" variant="outline" onClick={() => { setImageError(''); setKeyDialog('add') }}><ui.IconPlusOutlineRegular size={16} />{t('imageGenerationAddKey')}</Button></div>
          </section>
        </div>
      </>}
      </fieldset>}</div>)}
      {saveError && <p role="alert">{t('error')} · {saveError.safeMessage || saveError.code}</p>}
      {panel === 'vision' && <footer className="vc-settings-footer"><small>{t('configHint')}</small><Button variant="primary" className="vc-primary-action" type="submit" disabled={saving || catalog.status !== 'ready' || !selectedModel} aria-busy={saving}>{saving && <StateDot state="ongoing" />}{t(saving ? 'busy' : 'saveConfig')}</Button></footer>}
    </form>
    <Modal open={keyDialog !== null} onClose={closeKeyDialog} title={t(keyDialog === 'replace' ? 'imageGenerationReplaceKey' : 'imageGenerationAddKey')} closeLabel={t('close')} className="vc-dialog vc-image-key-modal" footer={<div className="vc-direct-dialog-actions"><Button variant="outline" disabled={saving || keySaving} onClick={closeKeyDialog}>{t('cancel')}</Button><Button variant="primary" type="submit" form={`${settingsId}-key-form`} disabled={saving || keySaving || (keyDialog === 'replace' ? !replaceKeyValue.trim() : !newKeyLabel.trim() || !newKeyValue.trim())} aria-busy={keySaving}>{keySaving && <StateDot state="ongoing" />}{t(keyDialog === 'replace' ? 'imageGenerationReplaceKey' : 'imageGenerationAddKey')}</Button></div>}>
      <form id={`${settingsId}-key-form`} onSubmit={event => { event.preventDefault(); if (!keySaving && !saving) void (keyDialog === 'replace' ? replaceImageKey() : addImageKey()) }}>
        <fieldset className="vc-settings-modal-fields vc-image-key-form" disabled={saving || keySaving}>
          <label htmlFor={`${settingsId}-key-name`}>{t('imageGenerationKeyLabel')}<Input id={`${settingsId}-key-name`} required readOnly={keyDialog === 'replace'} value={keyDialog === 'replace' ? config.imageSources.apiKeys.find(profile => profile.id === replaceKeyId)?.label ?? '' : newKeyLabel} maxLength={80} onChange={event => setNewKeyLabel(event.target.value)} /></label>
          <label htmlFor={`${settingsId}-key-value`}>{t('apiKey')}<Input id={`${settingsId}-key-value`} required type="password" autoComplete="new-password" value={keyDialog === 'replace' ? replaceKeyValue : newKeyValue} onChange={event => keyDialog === 'replace' ? setReplaceKeyValue(event.target.value) : setNewKeyValue(event.target.value)} /></label>
          <p className="vc-settings-description">{t('imageGenerationKeysHint')}</p>
          {imageError && <p className="vc-notice" role="alert">{imageError}</p>}
        </fieldset>
      </form>
    </Modal>
    <Modal open={advancedOpen} onClose={() => { if (!saving) { setAdvancedOpen(false); setSource(config.source); setSourceKey('') } }} title={t('galleryCustomSource')} closeLabel={t('close')} className="vc-dialog vc-custom-source-modal" contentClassName="vc-custom-source-scroll" footer={<div className="vc-dataset-actions"><Button variant="outline" disabled={saving} onClick={() => { setAdvancedOpen(false); setSource(config.source); setSourceKey('') }}>{t('cancel')}</Button><Button variant="primary" type="submit" form={settingsId + '-source-form'} disabled={saving}>{t(saving ? 'busy' : 'saveConfig')}</Button></div>}>
      <form id={settingsId + '-source-form'} onSubmit={event => { event.preventDefault(); save('source') }}><fieldset className="vc-settings-modal-fields" disabled={saving}><div className="vc-stack">
          <p>{t('galleryHint')}</p>
          <label>{t('endpoint')}<Input type="url" value={source.endpoint} onChange={event => setSource({ ...source, endpoint: event.target.value, provider: 'generic' })} /></label>
          <div className="vc-settings-fields">
            <label>{t('gallerySourceId')}<Input value={source.id} onChange={event => setSource({ ...source, id: event.target.value })} /></label>
            <label>{t('credentialRef')}<Input value={source.credentialRef} pattern="[A-Za-z_][A-Za-z0-9_]*|" onChange={event => setSource({ ...source, credentialRef: event.target.value })} /></label>
            <label>{t('apiKey')}<Input type="password" autoComplete="new-password" value={sourceKey} disabled={!source.credentialRef} placeholder={t('keyHint')} onChange={event => setSourceKey(event.target.value)} /><small>{t(config.sourceCredentialConfigured ? 'keySaved' : 'keyMissing')}</small></label>
            <label>{t('method')}<SelectField label={t('method')} value={source.method} disabled={saving} options={[{ value: 'GET', label: 'GET' }, { value: 'POST', label: 'POST' }]} onChange={value => setSource({ ...source, method: value as 'GET' | 'POST' })} /></label>
            {(['queryField', 'cursorField', 'pageSizeField', 'itemsPointer', 'idPointer', 'previewPointer', 'originalPointer', 'widthPointer', 'heightPointer', 'nextCursorPointer'] as const).map(key => <label key={key}>{t(key)}<Input value={source[key]} onChange={event => setSource({ ...source, [key]: event.target.value })} /></label>)}
            <label>{t('allowedOrigins')}<TextArea value={source.allowedMediaOrigins.join('\n')} onChange={event => setSource({ ...source, allowedMediaOrigins: lines(event.target.value) })} /></label>
          </div>
          <Button variant="outline" disabled={source.provider === 'generic'} onClick={() => setSource({ ...source, provider: 'generic' })}>{t('galleryUseCustom')}</Button>
        </div></fieldset></form>
    </Modal></>
  }

  const DatasetDialog = createStyleProfileDialog(React, ui)
  const useReferenceVirtualGrid = createReferenceVirtualGrid(React)
  const GalleryReferenceDialog = createGalleryReferenceDialog(React, ui)

  function ProfileRules({ rules, expanded, onToggle, t }: { rules: StyleView['rules']; expanded: readonly string[]; onToggle(dimension: string): void; t: WorkbenchText }) {
    // 侧栏和窄屏弹窗同时保留状态，各自生成 ID，避免展开按钮指向隐藏容器。
    const contentId = React.useId()
    const groups = dimensions.map(dimension => ({ dimension, rows: rules.filter(rule => rule.dimension === dimension) })).filter(group => group.rows.length)
    return <section className="vc-profile-rules">
      <div className="vc-readonly-rule-summary"><h3>{t('enabledRules')}</h3><Tag tone="neutral">{rules.length}</Tag></div>
      {!rules.length && <p className="vc-rule-empty">{t('noRules')}</p>}
      {!!groups.length && <>
        <div className="vc-profile-rule-chips" role="group" aria-label={t('enabledRules')}>{groups.map(({ dimension, rows }) => <Pill key={dimension} className="vc-profile-rule-chip" active={expanded.includes(dimension)} aria-expanded={expanded.includes(dimension)} aria-controls={`${contentId}-${dimension}`} onClick={() => onToggle(dimension)}><img className="vc-profile-rule-highlight" src={profileTabHighlight} alt="" width={90} height={30} aria-hidden="true" /><span>{t(dimension)}</span><span className="vc-profile-rule-chip-count">{rows.length}</span></Pill>)}</div>
        <div className="vc-profile-rule-details">{groups.map(({ dimension, rows }) => <AnimatedCollapse key={dimension} id={`${contentId}-${dimension}`} open={expanded.includes(dimension)} className="vc-profile-rule-collapse"><section className="vc-profile-rule-detail" aria-label={t(dimension)}><h4>{t(dimension)}</h4>{rows.map(rule => <article key={rule.ruleId}><p>{rule.statement}</p>{rule.condition && <small>{rule.condition}</small>}</article>)}</section></AnimatedCollapse>)}</div>
      </>}
    </section>
  }

  const useReferenceState = createReferenceStateHook(React)

  function TaskPending({ target, loading, errorCode, t, onRetry }: { target: string; loading: boolean; errorCode: string | undefined; t: WorkbenchText; onRetry(): void }) {
    return <section className="vc-task-detail" data-task-target={target} aria-label={t('taskDetails')} aria-busy={loading}>
      {errorCode ? <div className="vc-notice" role="alert">{t('error')} ({errorCode})<Button size="sm" onClick={onRetry}>{t('retry')}</Button></div>
        : <div className="vc-task-placeholder" role="status"><StateDot state="ongoing" /><h3>{t('taskDetails')}</h3><p>{t('busy')}</p></div>}
    </section>
  }

  function AnalysisScopeRoles({ id, plan, scope, t }: { id: string; plan: ReferenceState; scope: 'all' | 'pending' | 'reusable'; t: WorkbenchText }) {
    const counts = analysisRoleCounts(plan, scope)
    return <span id={id} className="vc-analysis-scope-roles">{(['positive', 'negative', 'undecided', 'mixed'] as const).filter(role => role === 'positive' || role === 'negative' || counts[role] > 0).map(role => <Tag key={role} tone={role === 'positive' ? 'success' : role === 'negative' ? 'warning' : 'neutral'}>{t(role === 'mixed' ? 'analysisMixedRoles' : role)} <strong>{counts[role]}</strong></Tag>)}</span>
  }
  function StyleEditor({ canvasAction, onSearch, onDirectCrop, canSearch, hasRecoverableRun, scopeSessionId, searchTrigger, style, snapshot, actions, t, report, busy, query, onQuery, clearQuery, openGallerySettings, task, referencePage, pendingStart, analysisRequest, onAnalysisRequestHandled, previewRefresh, workspaceView, onViewChange, viewId, useDatasets }: { canvasAction?: { serial: number; kind: 'references' | 'profile' } | undefined; onSearch(): void; onDirectCrop?: (() => void) | undefined; canSearch: boolean; hasRecoverableRun?: boolean | undefined; scopeSessionId?: string | undefined; searchTrigger: React.RefObject<HTMLButtonElement>; pendingStart: boolean; analysisRequest?: number | undefined; onAnalysisRequestHandled(): void; previewRefresh: number; style: StyleView; snapshot: CuratorSnapshot; actions: WorkbenchProps['actions']; t: WorkbenchText; report(work: () => Promise<unknown>): void; busy: boolean; query: string; onQuery(value: string): void; clearQuery(): void; openGallerySettings(): void; task: GalleryTaskView | undefined; referencePage: ClientState['referencePages'][string] | undefined; workspaceView: 'references' | 'execution' | 'datasets'; onViewChange(value: 'references' | 'execution' | 'datasets'): void; viewId: string; useDatasets: WorkbenchProps['useDatasets'] }) {
    const referencesView = workspaceView === 'references'
    const [visitedReferences, setVisitedReferences] = React.useState(referencesView)
    const [visitedDatasets, setVisitedDatasets] = React.useState(workspaceView === 'datasets')
    React.useEffect(() => {
      if (referencesView) setVisitedReferences(true)
      else if (workspaceView === 'datasets') setVisitedDatasets(true)
    }, [referencesView, workspaceView])
    const referencing = !!task && galleryTaskActive(task.status)
    const referenceProgress = task ? galleryTaskProgress(task) : undefined
    const rules = style.modelProfile ? style.modelProfile.options.filter(option => option.enabled && isMatchingRule(option.rule)).map(option => option.rule) : style.rules.filter(isMatchingRule)
    const [role, setRole] = React.useState<'positive' | 'negative'>('positive')
    const [analysisMenuOpen, setAnalysisMenuOpen] = React.useState(false)
    const [editingReference, setEditingReference] = React.useState<CuratorSnapshot['images'][number] | null>(null)
    React.useEffect(() => { setEditingReference(null) }, [style.styleId])
    const [filter, setFilter] = React.useState<'all' | 'positive' | 'negative' | 'undecided'>('all')
    const [view, setView] = React.useState<'grid' | 'list'>('grid'), [dragging, setDragging] = React.useState(false)
    const [inspectorOpen, setInspectorOpen] = React.useState(true)
    const [inspectorModalOpen, setInspectorModalOpen] = React.useState(false)
    const [datasetOpen, setDatasetOpen] = React.useState(false)
    const [canvasReferencesOpen, setCanvasReferencesOpen] = React.useState(false)
    const [canvasReferenceQuery, setCanvasReferenceQuery] = React.useState('')
    const [canvasReferenceFilter, setCanvasReferenceFilter] = React.useState<'all' | 'positive' | 'negative' | 'undecided'>('all')
    const canvasReferenceScroll = React.useRef<HTMLDivElement>(null)
    React.useEffect(() => { if (canvasReferencesOpen && canvasReferenceScroll.current) canvasReferenceScroll.current.scrollTop = 0 }, [canvasReferencesOpen, canvasReferenceQuery, canvasReferenceFilter])
    React.useEffect(() => { if (canvasAction?.kind === 'references') { setCanvasReferencesOpen(true); if (!scopeSessionId) void actions.loadReferences(style.styleId) } else if (canvasAction?.kind === 'profile') setDatasetOpen(true) }, [canvasAction?.serial])
    const [galleryOpen, setGalleryOpen] = React.useState(false)
    const [taskReferenceOpen, setTaskReferenceOpen] = React.useState(false)
    const [serverReferenceOpen, setServerReferenceOpen] = React.useState(false)
    const [dismissedRecoveryId, setDismissedRecoveryId] = React.useState<string | null>(null)
    const [previewId, setPreviewId] = React.useState<string | null>(null)
    const closePreview = React.useCallback(() => setPreviewId(null), [])
    const [analysisStarting, setAnalysisStarting] = React.useState(false)
    const [analysisStartMode, setAnalysisStartMode] = React.useState<'planning' | 'pending' | 'all' | null>(null)
    const [analysisPreference, setAnalysisPreference] = React.useState<'pending' | 'all'>('pending')
    const [fullAnalysisPlan, setAnalysisPlan] = React.useState<ReferenceState | null>(null)
    const [analysisScope, setAnalysisScope] = React.useState<'all' | 'positive' | 'negative'>('all')
    const analysisPlan = fullAnalysisPlan ? selectAnalysisReferences(fullAnalysisPlan, analysisScope) : null
    const scopeDescriptionId = React.useId()
    const handledAnalysisRequest = React.useRef<number | undefined>(undefined)
    const referenceState = useReferenceState(actions.referenceState, style.styleId, style.revision, `${style.analysis?.runId ?? ''}:${style.analysis?.status ?? ''}:${style.analysis?.observed ?? 0}:${style.modelProfile?.id ?? ''}:${style.modelProfile?.analysisRunId ?? ''}:${snapshot.configuration.revision}:${snapshot.workspaceRevision ?? ''}`, scopeSessionId, referencesView)
    const referenceStates = React.useMemo(() => new Map<string, ReferenceState['entries'][number]['state']>(referenceState.displayPlan?.entries.map(entry => [entry.imageVersionId, entry.state]) ?? []), [referenceState.displayPlan])
    const [expandedGroups, setExpandedGroups] = React.useState<string[]>([])
    const inspectorId = React.useId()
    const inspectorToggle = React.useRef<HTMLButtonElement>(null)
    const referencePane = React.useRef<HTMLDivElement>(null), referenceGrid = React.useRef<HTMLDivElement>(null), referenceScroll = React.useRef(0)
    const importTrigger = React.useRef<HTMLButtonElement>(null)
    const [imports, setImports] = React.useState<ImportRow[]>([]), [importMenuOpen, setImportMenuOpen] = React.useState(false), [importPage, setImportPage] = React.useState(0)
    const [pickerError, setPickerError] = React.useState('')
    const [pathOpen, setPathOpen] = React.useState(false), [sourcePath, setSourcePath] = React.useState(''), [pathKind, setPathKind] = React.useState<'file' | 'folder'>('folder'), [pathError, setPathError] = React.useState('')
    const importLifetime = React.useRef(new AbortController()), analysisPlanning = React.useRef<AbortController | null>(null)
    React.useEffect(() => () => { importLifetime.current.abort(); analysisPlanning.current?.abort() }, [])
    const refs = React.useMemo(() => referencesView || canvasReferencesOpen ? filterReferences(snapshot.images, style, '', 'all') : [], [referencesView, canvasReferencesOpen, snapshot.images, style.styleId, style.referenceIds])
    const roleCount = (value: typeof filter) => referencePage?.counts[value] ?? (value === 'all' ? refs.length : refs.filter(image => (image.role ?? 'undecided') === value).length)
    const visibleRefs = React.useMemo(() => !query.trim() && filter === 'all' ? refs : filterReferences(refs, style, query, filter), [refs, style.styleId, style.referenceIds, query, filter])
    const canvasRefs = React.useMemo(() => filterReferences(refs, style, canvasReferenceQuery, canvasReferenceFilter), [refs, style.styleId, style.referenceIds, canvasReferenceQuery, canvasReferenceFilter])
    const previewRefs = canvasReferencesOpen ? canvasRefs : visibleRefs
    const referenceIdentity = `${scopeSessionId ?? ''}:${style.styleId}`, referenceResetKey = JSON.stringify([referenceIdentity, query, filter])
    const previousReferenceKey = React.useRef(referenceResetKey)
    if (previousReferenceKey.current !== referenceResetKey) { previousReferenceKey.current = referenceResetKey; referenceScroll.current = 0 }
    const referenceWindow = useReferenceVirtualGrid({ scrollRef: referencePane, gridRef: referenceGrid, count: visibleRefs.length, identity: referenceIdentity, resetKey: referenceResetKey, view, enabled: referencesView, restoreOffset: () => referenceScroll.current })
    const importing = snapshot.configuration.limits
    const analysisDisabled = busy || referencing || !style.referenceIds.length || !snapshot.configuration.visionConfigured || ['paused', 'interrupted'].includes(style.analysis?.status ?? '') || snapshot.runs.some(run => run.kind === 'analyze' && run.styleId === style.styleId && ['created', 'running', 'pausing', 'paused', 'interrupted', 'cancelling'].includes(run.status))
    const analysis = style.analysis
    const analysisPaused = analysis?.status === 'paused'
    const analysisRecoverable = !!analysis && ['paused', 'interrupted', 'failed'].includes(analysis.status) && (analysis.continuation?.allowed ?? analysis.status !== 'failed')
    const analyzing = !!analysis && ['created', 'running', 'pausing', 'cancelling'].includes(analysis.status)
    const analysisBusy = analysisStarting || pendingStart || analyzing
    const profileReady = !referencing && !analysisBusy && !analysisPaused && (!!style.modelProfile && !style.modelProfile.stale || !!analysis?.summary && analysis.status === 'completed' && !analysis.stale)
    const needsModel = !snapshot.configuration.visionConfigured && !profileReady
    const analysisState = analysisBusy ? 'ongoing' : needsModel || analysis?.stale ? 'warning' : analysis?.status === 'failed' ? 'error' : analysis?.summary ? 'done' : 'idle'
    const analysisTransition = analysis?.status === 'pausing' || analysis?.status === 'cancelling'
    const analysisLabel = analysisBusy ? analysisTransition ? t(analysis.status) : t(!analysisStarting && analysis && analysis.observed === analysis.total && analysis.total > 0 ? 'summarizingStyle' : 'analyzingImages') : needsModel ? t('modelNeeded') : analysis?.stale ? t('needsAnalysis')
      : analysis?.status === 'completed' && analysis.summary ? t('analysisFinished') : analysis ? t(analysis.outcome === 'budget-exhausted' ? 'budgetExhausted' : analysis.status) : refs.length ? t('analysisReady') : ''
    const launchAnalysis = async (plan: ReferenceState, analysisMode: 'pending' | 'all') => {
      analysisPlanning.current = null; setAnalysisStarting(true); setAnalysisStartMode(analysisMode); setPickerError('')
      try {
        const result = await actions.startAnalysis({ operationId: id(), styleId: style.styleId, buildDataset: true, analysisMode, analysisScope, planDigest: plan.digest })
        // 切换素材集后不回写旧界面，已启动的任务仍由 Host 管理。
        if (!importLifetime.current.signal.aborted) { setAnalysisPlan(null); setInspectorOpen(true); actions.selectRun(resultId(result, 'runId')) }
      } catch (error) { if (!importLifetime.current.signal.aborted) { setAnalysisPlan(null); setPickerError(t('analysisPlanChanged')); referenceState.retry() } }
      finally { if (!importLifetime.current.signal.aborted) { setAnalysisStarting(false); setAnalysisStartMode(null) } }
    }
    const startAnalysis = async (preference: 'pending' | 'all' = 'pending') => {
      const controller = new AbortController()
      analysisPlanning.current?.abort(); analysisPlanning.current = controller
      setAnalysisPreference(preference); setAnalysisScope('all'); setAnalysisStarting(true); setAnalysisStartMode('planning'); setPickerError('')
      try {
        const plan = referenceState.plan ?? await referenceState.load(AbortSignal.any([importLifetime.current.signal, controller.signal]))
        if (controller.signal.aborted || importLifetime.current.signal.aborted) return
        setAnalysisPlan(plan)
      } catch (error) { if (!controller.signal.aborted && !importLifetime.current.signal.aborted) setPickerError(t('referenceStateError')) }
      finally { if (analysisPlanning.current === controller && !importLifetime.current.signal.aborted) { analysisPlanning.current = null; setAnalysisStarting(false); setAnalysisStartMode(null) } }
    }
    const cancelAnalysisStart = () => {
      // 只允许撤回范围预检；任务提交后的未知回执不通过关闭弹窗假装取消。
      if (analysisPlanning.current) { analysisPlanning.current.abort(); analysisPlanning.current = null; setAnalysisStarting(false); setAnalysisStartMode(null); setAnalysisPlan(null) }
      else if (!analysisStarting) setAnalysisPlan(null)
    }
    const analyze = (preference: 'pending' | 'all' = 'pending') => { if (!analysisDisabled && !analysisBusy) void startAnalysis(preference) }
    React.useEffect(() => {
      if (analysisRequest === undefined || handledAnalysisRequest.current === analysisRequest) return
      // 过程弹窗只传递一次操作意图；仍由当前素材集的范围预检确认是否重做。
      handledAnalysisRequest.current = analysisRequest; onAnalysisRequestHandled()
      if (!analysisDisabled && !analysisBusy) void startAnalysis('all')
      else setPickerError(t('analysisPlanChanged'))
    }, [analysisRequest, referencesView])
    const openPaths = () => report(async () => {
      setPickerError('')
      try {
        await importPickedReferences(actions, { styleId: style.styleId, role, limits: importing }, () => actions.pickLocalReferences('references', importLifetime.current.signal), rows => { setImports(rows); setImportPage(0) }, importLifetime.current.signal)
      } catch (error) { if (!importLifetime.current.signal.aborted) setPickerError(t('localPickerError')) }
    })
    const openGalleryFromMenu = () => {
      // 菜单项即将卸载；让弹窗保存稳定的返回焦点，关闭后回到“添加引用”。
      importTrigger.current?.focus({ preventScroll: true }); setGalleryOpen(true)
    }
    const addPath = () => report(async () => {
      const path = sourcePath.trim().replace(/^"|"$/g, '')
      if (!path) return
      setPathError(''); setPickerError('')
      let selectionRead = false
      try {
        await importPickedReferences(actions, { styleId: style.styleId, role, limits: importing }, () => actions.listLocalReferences(path, pathKind, importLifetime.current.signal), rows => { selectionRead = true; setImports(rows); setImportPage(0); setPathOpen(false) }, importLifetime.current.signal)
      } catch (error) { if (!importLifetime.current.signal.aborted) { if (selectionRead) setPickerError(t('localPickerError')); else setPathError(t('localPathError')) } }
    })
    const statusKeys = { queued: 'importQueued', processing: 'importProcessing', imported: 'imported', failed: 'failed', skipped: 'importSkipped', unconfirmed: 'importUnconfirmed' } as const
    const fileSize = (size: number) => size >= 1024 * 1024 ? `${(size / (1024 * 1024)).toFixed(1)} MB` : size >= 1024 ? `${(size / 1024).toFixed(1)} KB` : `${size} B`
    const importPages = Math.max(1, Math.ceil(imports.length / importing.pageSize)), currentImportPage = Math.min(importPage, importPages - 1)
    const summary = style.modelProfile?.summary ?? analysis?.summary
    const groups = style.modelProfile?.groups ?? summary?.organization?.groups ?? []
    const closeInspector = () => { setInspectorOpen(false); requestAnimationFrame(() => inspectorToggle.current?.focus({ preventScroll: true })) }
    // 两种容器共用同一份内容和展开状态；窄屏焦点与 Escape 由原生 Modal 管理。
    const profileContent = <>
      <div className="vc-profile-state" data-analyzing={analysisBusy} role="status" aria-live="polite">
        <div className="vc-profile-status-heading"><Tag tone={profileReady ? 'success' : analysisState === 'error' ? 'danger' : analysisState === 'warning' ? 'warning' : analysisBusy ? 'info' : 'neutral'}>{profileReady ? t('profileReady') : analysisLabel || t('noImages')}</Tag>{analysisBusy && analysis && <span className="vc-profile-status-count">{analysis.observed} / {analysis.total}</span>}</div>
        {analysisBusy && <picture className="vc-profile-analysis-art" aria-hidden="true"><source media="(prefers-reduced-motion: reduce)" srcSet={analysisPoster} /><img src={analysisTransition ? analysisPoster : analysisAnimation} alt="" width={120} height={120} decoding="async" /></picture>}
        {analysisBusy && analysis && analysis.total > 0 && <div className="vc-profile-analysis-track" role="progressbar" aria-label={t('analysisProgress')} aria-valuemin={0} aria-valuemax={analysis.total} aria-valuenow={analysis.observed}><span style={{ width: `${Math.min(100, analysis.observed / analysis.total * 100)}%` }} /></div>}
      </div>
      {summary && <section className="vc-profile-intro"><h3>{summary.name}</h3><p>{summary.summary}</p><Button size="sm" variant="ghost" onClick={() => setDatasetOpen(true)}>{t('profileReadMore')}<ui.IconChevronRightOutlineRegular size={14} /></Button></section>}
      {style.modelProfile?.stale && <p className="vc-notice">{t('analysisStale')}</p>}
      <ProfileRules rules={rules} expanded={expandedGroups} onToggle={dimension => setExpandedGroups(current => current.includes(dimension) ? current.filter(value => value !== dimension) : [...current, dimension])} t={t} />
      {!!groups.length && <section className="vc-profile-groups"><div className="vc-readonly-rule-summary"><h3>{t('profileVariants')}</h3></div>{groups.map(group => <DisclosureRow key={group.groupId} className="vc-profile-variant" rowClassName="vc-profile-disclosure-row" contentClassName="vc-profile-disclosure-content" titleClassName="vc-profile-disclosure-title" icon={<ui.IconChevronDownOutlineRegular size={14} />} title={group.name} open={expandedGroups.includes(group.groupId)} expandable expandOnRowClick onToggle={() => setExpandedGroups(current => current.includes(group.groupId) ? current.filter(value => value !== group.groupId) : [...current, group.groupId])}><p className="vc-profile-variant-description">{group.description}</p></DisclosureRow>)}</section>}
      <footer className="vc-profile-actions">
        <div className="vc-profile-action-heading"><span>{t('profileAnalysisActions')}</span>{analysis && <Button size="sm" variant="ghost" onClick={() => actions.openAnalysis(analysis.runId)}><ui.IconListPenOutlineRegular size={14} />{t('analysisProcess')}</Button>}</div>
        <div className="vc-profile-analysis-actions">
          {analysisRecoverable && analysis ? <Button variant="outline" disabled={busy || referencing || !snapshot.configuration.visionConfigured} aria-busy={busy || undefined} onClick={() => report(() => actions.resumeAnalysis(analysis.runId))}>{busy && <StateDot state="ongoing" />}{t('resumeAnalysis')}</Button> : <Button variant="outline" disabled={analysisDisabled || analysisBusy} aria-busy={analysisBusy || undefined} onClick={() => analyze()}>{analysisBusy ? <StateDot state="ongoing" /> : <ui.IconSparkleRegular size={16} />}{t(analysisBusy ? 'analysisBusy' : analysis || style.modelProfile || task && !referencing ? 'resumeAnalysis' : 'analyze')}</Button>}
          {(analysis || style.modelProfile) && <Menu className="vc-profile-more" listClassName="vc-menu" portal open={analysisMenuOpen} onClose={() => setAnalysisMenuOpen(false)} items={[{ id: 'reanalyze', label: t('reanalyze'), disabled: analysisDisabled || analysisBusy }]} onSelect={() => { setAnalysisMenuOpen(false); analyze('all') }} anchor={<Button variant="outline" aria-label={t('profileAnalysisActions')} aria-haspopup="menu" aria-expanded={analysisMenuOpen} onClick={() => setAnalysisMenuOpen(value => !value)}><ui.IconChevronDownOutlineRegular size={14} /></Button>} />}
        </div>
      </footer>
    </>
    return <div className="vc-image-workspace" data-inspector-open={inspectorOpen && referencesView} data-view={workspaceView}>
      <div className="vc-reference-panel" id={`${viewId}-references`} role="tabpanel" aria-labelledby={`${viewId}-references-tab`} hidden={!referencesView}><div className="vc-library-pane" ref={referencePane} onScroll={event => { if (referencesView && referenceWindow.ready) referenceScroll.current = event.currentTarget.scrollTop }}>{(visitedReferences || referencesView) && <>
      <DatasetBackground useDatasets={useDatasets} actions={actions} style={style} t={t} onOpen={() => setDatasetOpen(true)} onView={() => onViewChange('datasets')} />
      {task && (referencing || task.source === 'completed-search') && <GalleryTaskStatus task={task} t={t} onStop={() => report(() => actions.stopGalleryReferences(task.id))} />}
      {task && referenceProgress && galleryTaskRecoverable(task.status) && <div className="vc-gallery-recovery-entry"><Button variant="ghost" className="vc-gallery-recovery-entry-card" aria-label={t('galleryRecoveryResume')} onClick={() => setDismissedRecoveryId(null)}><span className="vc-gallery-recovery-entry-icon"><ui.IconArchiveCheckOutlineRegular size={20} /></span><span className="vc-gallery-recovery-entry-copy"><span className="vc-gallery-recovery-entry-title">{t(task.source === 'completed-search' ? 'taskReferenceRecoveryTitle' : 'galleryRecoveryPending')}</span><span className="vc-gallery-recovery-entry-meta">{t('galleryRecoverySaved')} <strong>{referenceProgress.referenced}</strong> / {task.total}<span> · {t('galleryRecoveryRemaining')} {Math.max(0, task.total - referenceProgress.referenced)}</span></span></span><span className="vc-gallery-recovery-entry-action"><ui.IconPlayOutlineMedium size={14} />{t('galleryRecoveryResume')}</span></Button></div>}
      <div className="vc-reference-toolbar"><h2>{t('references')} <span className="vc-count">{style.referenceIds.length}</span></h2>
        <div className="vc-reference-filter"><SelectField label={t('filterRole')} value={filter} options={(['all', 'positive', 'negative', 'undecided'] as const).filter(value => value !== 'undecided' || roleCount(value) || filter === value).map(value => ({ value, label: `${t(value === 'all' ? 'allReferenceTypes' : value)} · ${roleCount(value)}` }))} onChange={value => setFilter(value as typeof filter)} /></div>
        <div className="vc-library-search"><Input icon={<ui.IconSearchOutlineRegular size={16} />} className="vc-image-search" aria-label={t('filterImages')} placeholder={t('searchReferences')} value={query} onChange={event => onQuery(event.target.value)} /></div>
        <div className="vc-view-switch" role="group" aria-label={t('viewMode')}>{(['grid', 'list'] as const).map(value => <Button key={value} size="sm" variant="ghost" aria-pressed={view === value} onClick={() => setView(value)}>{t(value === 'grid' ? 'gridView' : 'listView')}</Button>)}</div>
        {(query || filter !== 'all') && <small className="vc-filter-result" role="status">{t('visibleImages')} {visibleRefs.length}</small>}
        <div className="vc-reference-actions vc-reference-toolbar-actions">
          <ui.Tooltip portal side="bottom" disabled={inspectorOpen} label={t(analysisBusy ? 'analysisBusy' : 'profileInspector')}><Button ref={inspectorToggle} hidden={inspectorOpen} className="vc-toolbar-action vc-profile-dock-toggle" variant="ghost" aria-label={t('profileInspector')} aria-expanded={inspectorOpen} aria-controls={inspectorId} onClick={() => setInspectorOpen(true)}>{analysisBusy ? <StateDot state="ongoing" /> : <ui.IconListPenOutlineRegular size={16} />}<span>{t('profileInspector')}</span></Button></ui.Tooltip>
          <ui.Tooltip portal side="bottom" disabled={inspectorModalOpen} label={t(analysisBusy ? 'analysisBusy' : 'profileInspector')}><Button hidden={inspectorModalOpen} className="vc-toolbar-action vc-profile-modal-toggle" variant="ghost" aria-label={t('profileInspector')} aria-haspopup="dialog" aria-expanded={inspectorModalOpen} onClick={() => setInspectorModalOpen(true)}>{analysisBusy ? <StateDot state="ongoing" /> : <ui.IconListPenOutlineRegular size={16} />}<span>{t('profileInspector')}</span></Button></ui.Tooltip>
          <Menu className="vc-import-picker" listClassName="vc-menu" open={importMenuOpen} onClose={() => setImportMenuOpen(false)} portal autoFocus selectedId={`role:${role}`} items={[
            { type: 'label', id: 'import-role', text: t('role') },
            ...(['positive', 'negative'] as const).map(value => ({ id: `role:${value}`, label: t(value) })),
            { type: 'separator', id: 'role-separator' },
            { id: 'local', label: t('referenceLocal'), disabled: busy || referencing }, { id: 'gallery', label: t('galleryReference'), disabled: busy }, { id: 'server', label: t('serverReferenceTitle'), disabled: busy || referencing }, { id: 'task', label: t('taskReferenceTitle'), disabled: busy || referencing }, { id: 'path', label: t('referenceByPath'), disabled: busy || referencing },
          ]} onSelect={value => { if (value === 'role:positive' || value === 'role:negative') { setRole(value === 'role:positive' ? 'positive' : 'negative'); return }; setImportMenuOpen(false); if (value === 'path') { importTrigger.current?.focus({ preventScroll: true }); setPathError(''); setPathOpen(true) } else if (value === 'gallery') openGalleryFromMenu(); else if (value === 'server') setServerReferenceOpen(true); else if (value === 'task') setTaskReferenceOpen(true); else if (value === 'local') openPaths() }}
            anchor={<ui.Tooltip portal side="bottom" label={t('importMaterials')} disabled={importMenuOpen}><Button ref={importTrigger} variant="outline" className="vc-toolbar-action vc-add-reference" aria-label={t('importMaterials')} disabled={busy} aria-haspopup="menu" aria-expanded={importMenuOpen} onClick={() => setImportMenuOpen(value => !value)}><ui.IconPlusOutlineRegular size={16} /><span>{t('importMaterials')}</span></Button></ui.Tooltip>} />
        </div>
      </div>
      <section className="vc-library vc-stack" data-dragging={dragging && !busy}
        onDragOver={event => { if (event.dataTransfer.types.includes('Files')) { event.preventDefault(); event.dataTransfer.dropEffect = 'none'; setDragging(true) } }}
        onDragLeave={event => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDragging(false) }}
        onDrop={event => {
          event.preventDefault(); setDragging(false)
          if (busy) return
          // 浏览器 File 不提供可靠的本机绝对路径，不能把文件名猜成路径或回退成复制上传。
          setImports([{ id: 0, name: t('droppedSelection'), size: 0, status: 'failed', reason: 'localPathRequired' }])
        }}>
        {dragging && !busy && <div className="vc-drop-indicator">{t('dropHint')}</div>}
        {visibleRefs.length ? <div ref={referenceGrid} role="list" aria-label={t('references')} data-reference-total={visibleRefs.length} className={`vc-image-grid vc-reference-grid${view === 'list' ? ' vc-image-list' : ''}`}>
          {referenceWindow.before && <div aria-hidden="true" style={{ gridColumn: '1 / -1', height: referenceWindow.top }} />}
          {visibleRefs.slice(referenceWindow.start, referenceWindow.end).map((image, index) => {
          const status = referenceStates.get(image.imageVersionId)
          return <figure role="listitem" aria-posinset={referenceWindow.start + index + 1} aria-setsize={visibleRefs.length} key={image.referenceId} style={{ '--vc-image-ratio': image.width / image.height } as React.CSSProperties}>
            <div className="vc-reference-media"><ReferencePreview src={resource(image.thumbnailPath ?? image.previewPath)} href={resource(image.previewPath)} alt={image.name} width={image.width} height={image.height} refreshKey={previewRefresh} t={t} onPreview={() => setPreviewId(image.referenceId ?? image.imageVersionId)} /></div>{status && <Tag className="vc-reference-status" tone={status === 'analyzed' ? 'success' : status === 'needs-update' ? 'warning' : 'neutral'}>{t(status === 'analyzed' ? 'referenceAnalyzed' : status === 'needs-update' ? 'referenceNeedsUpdate' : 'referencePending')}</Tag>}
            <figcaption><span className="vc-image-name" title={image.localPath ?? image.name}>{image.source === 'provider' ? image.name : image.name.split(/[\\/]/).at(-1)}</span><small>{image.width} × {image.height}</small><Tag tone={image.role === 'positive' ? 'info' : image.role === 'negative' ? 'danger' : 'neutral'}>{t(image.role === 'positive' ? 'positive' : image.role === 'negative' ? 'negative' : 'undecided')}</Tag>{image.intent === 'dimensions' && <small className="vc-reference-dimensions">{image.dimensions?.map(dimension => t(dimension)).join(' · ')}</small>}</figcaption>
          </figure>
        })}
          {referenceWindow.after && <div aria-hidden="true" style={{ gridColumn: '1 / -1', height: referenceWindow.bottom }} />}
        </div>
          : refs.length ? <div className="vc-empty vc-filter-empty"><ui.IconSearchOutlineRegular size={28} /><h3>{t('noMatches')}</h3><Button variant="outline" onClick={() => { clearQuery(); setFilter('all') }}>{t('resetFilters')}</Button></div>
          : referencing || referencePage?.loading || !referencePage && style.referenceIds.length > 0 ? null : <div className="vc-empty vc-import-empty"><img className="vc-reference-empty-art" src={referenceEmptyArtwork} alt="" width={168} height={126} decoding="async" /><div className="vc-reference-empty-copy"><h3>{t('referenceEmptyTitle')}</h3><p>{t('referenceEmptyHint')}</p><div className="vc-reference-empty-actions"><Button variant="primary" className="vc-primary-action" disabled={busy} onClick={() => setGalleryOpen(true)}><ui.IconFolderOpenOutlineRegular size={16} />{t('galleryReference')}</Button><Button variant="outline" disabled={busy || referencing} onClick={openPaths}><ui.IconPlusOutlineRegular size={16} />{t('referenceLocal')}</Button></div><small>{t('acceptedFormats')}</small></div></div>}
        {(referencing || referencePage?.loading || !referencePage && style.referenceIds.length > 0) && !refs.length && <GallerySkeleton referenceGrid kind="photos" count={Math.min(snapshot.configuration.limits.pageSize, referencing ? Math.max(1, task.total) : Math.max(1, style.referenceIds.length))} label={t('galleryLoading')} />}
        {snapshot.collectionPaging ? <>
          {(refs.length < (referencePage?.total ?? style.referenceIds.length) || referencePage?.loading) && <div className="vc-reference-loaded" role="status">{t('referenceLoaded')} {refs.length} / {referencePage?.total ?? style.referenceIds.length}</div>}
          {referencePage?.error && <div className="vc-notice" role="alert">{t('referenceLoadError')}<Button size="sm" onClick={() => { void actions.loadReferences(style.styleId, !!referencePage.nextPageToken) }}>{t('retry')}</Button></div>}
          <GalleryLoadMore showSkeleton={false} hasMore={!!referencePage?.nextPageToken} loading={!!referencePage?.loading && refs.length > 0} disabled={!!referencePage?.error} version={`${style.styleId}:${refs.length}:${referencePage?.nextPageToken ?? ''}`} kind="photos" label={t('galleryLoading')} onLoad={() => { void actions.loadMoreImages() }} />
        </> : snapshot.nextPageToken && <Button onClick={() => report(actions.loadMoreImages)}>{t('more')}</Button>}
        {pickerError && <p className="vc-notice" role="alert">{pickerError}</p>}
        {!!imports.length && <section className="vc-import-report" aria-label={t('importResults')}><div className="vc-row"><h3>{t('importResults')}</h3><span role="status" aria-live="polite">{t('imported')} {imports.filter(row => row.status === 'imported').length} / {imports.length}</span></div>
          {imports.some(row => row.status === 'failed' || row.status === 'unconfirmed') && <p role="alert">{t('partialImport')}</p>}
          <div className="vc-import-table-scroll" role="region" aria-label={t('importResults')} tabIndex={0}><table className="vc-import-table"><caption className="vc-sr-only">{t('importResults')}</caption><thead><tr><th scope="col">{t('fileName')}</th><th scope="col">{t('fileSize')}</th><th scope="col">{t('fileStatus')}</th><th scope="col">{t('fileDetails')}</th></tr></thead><tbody>{imports.slice(currentImportPage * importing.pageSize, (currentImportPage + 1) * importing.pageSize).map(row => <tr key={row.id}><th scope="row">{row.name}</th><td>{fileSize(row.size)}</td><td><Tag tone={row.status === 'imported' ? 'success' : row.status === 'failed' ? 'danger' : row.status === 'unconfirmed' ? 'warning' : 'neutral'}>{t(statusKeys[row.status])}</Tag></td><td>{row.reason ? <span>{t(row.reason)}{row.error && <code>{row.error.code}</code>}</span> : row.status === 'imported' ? t('importSaved') : t('importWaiting')}</td></tr>)}</tbody></table></div>
          {importPages > 1 && <div className="vc-import-pagination"><Button size="sm" variant="outline" disabled={!currentImportPage} onClick={() => setImportPage(value => value - 1)}>{t('previousPage')}</Button><span>{currentImportPage + 1} / {importPages}</span><Button size="sm" variant="outline" disabled={currentImportPage + 1 >= importPages} onClick={() => setImportPage(value => value + 1)}>{t('nextPage')}</Button></div>}
        </section>}
      </section>
      {!!refs.length && <p className="vc-reference-purpose"><ui.IconInfoOutlineRegular size={14} />{t('referencePurpose')}</p>}
      </>}</div>
      </div>
      {(visitedDatasets || workspaceView === 'datasets') && <div className="vc-datasets-panel" id={`${viewId}-datasets`} role="tabpanel" aria-labelledby={`${viewId}-datasets-tab`} hidden={workspaceView !== 'datasets'}><DatasetWorkspace useDatasets={useDatasets} actions={actions} t={t} currentProfile={style.modelProfile} canGenerate={!!style.modelProfile && !style.modelProfile.stale} onGenerate={() => setDatasetOpen(true)} onOrganize={() => analyze()} canOrganize={!analysisDisabled && !analysisBusy} /></div>}
      <aside id={inspectorId} className="vc-profile-dock" hidden={!inspectorOpen || !referencesView} aria-label={t('profileInspector')} onKeyDown={event => { if (event.key === 'Escape' && !event.defaultPrevented) { event.preventDefault(); closeInspector() } }}>
        <header className="vc-profile-header"><h2>{t('profileInspector')}</h2><Button size="sm" variant="ghost" onClick={closeInspector}>{t('collapse')}<ui.IconChevronRightOutlineRegular size={14} /></Button></header>
        <div className="vc-profile-content">{profileContent}</div>
      </aside>
      {task && galleryTaskRecoverable(task.status) && dismissedRecoveryId !== task.id && <GalleryTaskRecovery key={task.id} task={task} name={style.name} t={t} onClose={() => setDismissedRecoveryId(task.id)} onResume={() => actions.resumeGalleryReferences(task.id)} onCancel={() => actions.stopGalleryReferences(task.id)} />}
      {editingReference && <ReferenceEditor key={editingReference.referenceId} image={editingReference} style={style} actions={actions} t={t} onClose={() => setEditingReference(null)} />}
      <ImageGallery key={scopeSessionId ?? ''} images={previewRefs.flatMap(image => { const path = resource(image.previewPath); return path ? [{ id: image.referenceId ?? image.imageVersionId, path, name: image.name }] : [] })} selectedId={referencesView || canvasReferencesOpen ? previewId : null} onSelect={setPreviewId} onClose={closePreview} t={t} />
      {taskReferenceOpen && <TaskReferenceDialog key={scopeSessionId ?? ''} style={style} role={role} onRole={setRole} maxFiles={snapshot.configuration.limits.maxImportFiles} cachePolicy={{ ttlMs: snapshot.configuration.limits.batchCacheTtlMs ?? 0, maxViews: snapshot.configuration.limits.batchCacheMaxViews ?? 0, resourceTtlMs: snapshot.configuration.limits.sessionGrantTtlMs ?? 0 }} actions={actions} t={t} onClose={() => { setTaskReferenceOpen(false); importTrigger.current?.focus({ preventScroll: true }) }} />}
      {serverReferenceOpen && <ServerReferenceDialog key={style.styleId + ':' + (scopeSessionId ?? '')} style={style} role={role} onRole={setRole} pageSize={snapshot.configuration.limits.pageSize} maxFiles={snapshot.configuration.limits.maxImportFiles} actions={actions} t={t} onClose={() => { setServerReferenceOpen(false); importTrigger.current?.focus({ preventScroll: true }) }} />}
      <Modal open={inspectorModalOpen && referencesView} onClose={() => setInspectorModalOpen(false)} title={t('profileInspector')} closeLabel={t('close')} className="vc-dialog vc-profile-modal" contentClassName="vc-profile-modal-scroll"><div className="vc-profile-content">{profileContent}</div></Modal>
      <Modal open={canvasReferencesOpen} onClose={() => setCanvasReferencesOpen(false)} title={t('workflowReferenceDialog')} closeLabel={t('close')} className="vc-dialog vc-canvas-reference-modal" contentClassName="vc-canvas-reference-content"
        footer={<div className="vc-canvas-reference-footer">
          <div className="vc-canvas-reference-pagination"><small aria-live="polite">{t('visibleImages')} {canvasRefs.length} · {t('loadedImages')} {refs.length} / {referencePage?.total ?? style.referenceIds.length}</small>
            {referencePage?.loading && <StateDot state="ongoing" />}
            {referencePage?.nextPageToken && <Button size="sm" variant="outline" disabled={referencePage.loading} onClick={() => { void actions.loadReferences(style.styleId, true) }}>{t('workflowLoadMore')}</Button>}
          </div>
          <div className="vc-canvas-reference-footer-actions"><Button variant="outline" onClick={() => setCanvasReferencesOpen(false)}>{t('close')}</Button>
            {analysis && (analysisBusy || analysisRecoverable) ? <Button variant="primary" onClick={() => actions.openAnalysis(analysis.runId)}>{t('workflowAnalysisDetails')}</Button> : <Button variant="primary" disabled={analysisDisabled || analysisBusy} onClick={() => analyze()}>{analysisBusy ? <StateDot state="ongoing" /> : <ui.IconSparkleRegular size={16} />}{t('workflowAnalyze')}</Button>}
          </div>
        </div>}>
        <div className="vc-canvas-reference-overview">
          <div><strong>{style.name}</strong><p>{t('workflowReferenceDialogHint')}</p></div>
          <div className="vc-canvas-reference-counts">{(['positive', 'negative', 'undecided'] as const).map(value => <Tag key={value} tone={value === 'positive' ? 'info' : 'neutral'}>{t(value)} {roleCount(value)}</Tag>)}</div>
        </div>
        <div className="vc-canvas-reference-toolbar">
          <div className="vc-canvas-reference-import-actions">
            <div className="vc-canvas-reference-import-role"><span>{t('role')}</span><SelectField label={t('role')} value={role} options={(['positive', 'negative'] as const).map(value => ({ value, label: t(value) }))} onChange={value => { if (value === 'positive' || value === 'negative') setRole(value) }} /></div>
            <Button variant="outline" disabled={busy || referencing} onClick={openPaths}><ui.IconPlusOutlineRegular size={16} />{t('workflowImportAction')}</Button>
            <Button variant="ghost" disabled={busy} onClick={() => setTaskReferenceOpen(true)}>{t('taskReferenceTitle')}</Button>
            <Button variant="ghost" disabled={busy} onClick={() => setGalleryOpen(true)}>{t('galleryReference')}</Button>
          </div>
          <div className="vc-canvas-reference-filters">
            <Input value={canvasReferenceQuery} placeholder={t('filterImages')} aria-label={t('filterImages')} onChange={event => setCanvasReferenceQuery(event.target.value)} />
            <SelectField label={t('filterRole')} value={canvasReferenceFilter} options={(['all', 'positive', 'negative', 'undecided'] as const).map(value => ({ value, label: t(value === 'all' ? 'workflowReferenceAllRoles' : value) }))} onChange={value => { if (value === 'all' || value === 'positive' || value === 'negative' || value === 'undecided') setCanvasReferenceFilter(value) }} />
            <Button size="sm" variant="ghost" disabled={!canvasReferenceQuery && canvasReferenceFilter === 'all'} onClick={() => { setCanvasReferenceQuery(''); setCanvasReferenceFilter('all') }}>{t('resetFilters')}</Button>
          </div>
        </div>
        {pickerError && <p role="alert" className="vc-notice">{pickerError}</p>}
        {referencePage?.error && <p className="vc-notice" role="alert">{t('referenceStateError')}<Button size="sm" variant="ghost" onClick={() => { void actions.loadReferences(style.styleId) }}>{t('retry')}</Button></p>}
        {imports.length > 0 && <p className="vc-flow-muted" role="status">{t('imported')} {imports.filter(row => row.status === 'imported').length} / {imports.length} · {t('failed')} {imports.filter(row => row.status === 'failed' || row.status === 'unconfirmed').length}</p>}
        <div ref={canvasReferenceScroll} className="vc-canvas-reference-scroll" tabIndex={0} aria-label={t('workflowReferenceDialog')}>
          {canvasRefs.length > 0 ? <div className="vc-canvas-reference-grid" role="list" aria-label={t('references')} aria-busy={referencePage?.loading || undefined}>{canvasRefs.map((image, index) => {
            const path = resource(image.thumbnailPath ?? image.previewPath), imageId = image.referenceId ?? image.imageVersionId
            return <figure key={imageId} role="listitem"><div className="vc-canvas-reference-media">
              {path && <ReferencePreview src={path} href={resource(image.previewPath)} alt={image.name} width={image.width} height={image.height} refreshKey={previewRefresh} t={t} onPreview={() => setPreviewId(imageId)} />}
              <span className="vc-canvas-reference-index" aria-hidden="true">{String(index + 1).padStart(2, '0')}</span>
            </div><figcaption><ui.Tooltip portal label={image.name}><Button variant="ghost" className="vc-canvas-reference-name" onClick={() => setPreviewId(imageId)}>{image.name}</Button></ui.Tooltip><div className="vc-canvas-reference-details"><small>{image.width} × {image.height}</small><Tag tone={image.role === 'positive' ? 'info' : 'neutral'}>{t(image.role ?? 'undecided')}</Tag></div></figcaption></figure>
          })}</div> : referencePage?.loading ? <div className="vc-canvas-reference-grid" role="status" aria-label={t('galleryLoading')} aria-busy="true">{[0, 1, 2, 3, 4, 5].map(index => <div key={index} className="vc-canvas-reference-skeleton" aria-hidden="true"><span className="vc-skeleton-fill" /><span className="vc-skeleton-fill" /></div>)}</div> : <div className="vc-canvas-reference-empty" role="status"><strong>{t(refs.length ? 'noMatches' : 'referenceEmptyTitle')}</strong><p>{t(refs.length ? 'filterImages' : 'referenceEmptyHint')}</p>{refs.length > 0 && <Button variant="outline" onClick={() => { setCanvasReferenceQuery(''); setCanvasReferenceFilter('all') }}>{t('resetFilters')}</Button>}</div>}
        </div>
      </Modal>
      <DatasetDialog useDatasets={useDatasets} onSearch={() => { setDatasetOpen(false); setInspectorModalOpen(false); onSearch() }} open={datasetOpen} onClose={() => setDatasetOpen(false)} onAnalyze={() => { setDatasetOpen(false); analyze() }} canAnalyze={!analysisDisabled && !analysisBusy} style={style} snapshot={snapshot} actions={actions} t={t} busy={busy} />
      <Modal open={!!analysisPlan || analysisStarting} onClose={cancelAnalysisStart} closeOnBackdropClick={false} title={t('analysisSelectionTitle')} closeLabel={t('close')} className="vc-dialog vc-analysis-start-modal" contentClassName="vc-analysis-scope-content" footer={<div className="vc-analysis-scope-footer"><span>{t('analysisScopeActionHint')}</span><Button variant="outline" disabled={analysisStarting && analysisStartMode !== 'planning'} onClick={cancelAnalysisStart}>{t('cancel')}</Button></div>}>
        {!analysisPlan && analysisStarting && <div className="vc-analysis-plan-loading" role="status" aria-label={t('analysisPreparing')}><span className="vc-skeleton-fill vc-skeleton-title" /><span className="vc-skeleton-fill" /><span className="vc-skeleton-fill" /></div>}{analysisPlan && <div className="vc-analysis-scope-body">
          <div className="vc-row" role="group" aria-label={t('analysisRoleSelection')}>{(['all', 'positive', 'negative'] as const).map(scope => <Button key={scope} size="sm" variant={analysisScope === scope ? 'outline' : 'ghost'} aria-pressed={analysisScope === scope} disabled={analysisStarting} onClick={() => setAnalysisScope(scope)}>{t(scope === 'all' ? 'analysisAllRoles' : scope === 'positive' ? 'analysisOnlyPositive' : 'analysisOnlyNegative')} {fullAnalysisPlan ? selectAnalysisReferences(fullAnalysisPlan, scope).total : 0}</Button>)}</div>
          <p className="vc-search-launch-hint">{t('analysisRoleHint')}</p>
          <div className="vc-analysis-scope-intro"><div><div className="vc-analysis-scope-status"><Tag tone="success">{t('referenceAnalyzed')} {analysisPlan.reusable}</Tag><Tag tone="info">{t('referencePending')} {analysisPlan.pending - analysisPlan.changed}</Tag>{analysisPlan.changed > 0 && <Tag tone="warning">{t('referenceNeedsUpdate')} {analysisPlan.changed}</Tag>}</div><p>{t('analysisReuseHint')}</p></div><img src={analysisScopeArtwork} alt="" className="vc-analysis-scope-art" width={480} height={377} aria-hidden="true" /></div>
          {analysisPlan.changed > 0 && <p className="vc-analysis-scope-changed">{t('analysisChangedHint')}</p>}
          <div className="vc-analysis-scope-options">
            <Button variant="ghost" className="vc-analysis-scope-option" data-preferred={analysisPreference === 'pending'} aria-describedby={`${scopeDescriptionId}-pending`} aria-label={`${t(analysisPlan.pending ? 'analysisPendingOnly' : 'analysisReuseSummary')}${analysisPlan.pending ? ` ${analysisPlan.pending}` : ''}`} disabled={analysisStarting || analysisDisabled || analysisPlan.total === 0} aria-busy={analysisStartMode === 'pending' || undefined} onClick={() => { void launchAnalysis(analysisPlan, 'pending') }}><span className="vc-analysis-scope-option-top">{analysisStartMode === 'pending' ? <StateDot state="ongoing" /> : <ui.IconSparkleRegular size={18} />}<span className="vc-analysis-scope-option-recommended">{t('analysisScopeRecommended')}</span></span><strong className="vc-analysis-scope-option-title">{t(analysisPlan.pending ? 'analysisPendingOnly' : 'analysisReuseSummary')}</strong><span className="vc-analysis-scope-option-count"><strong>{analysisPlan.pending || analysisPlan.reusable}</strong> {t('analysisScopeImages')}</span><AnalysisScopeRoles id={`${scopeDescriptionId}-pending`} plan={analysisPlan} scope={analysisPlan.pending ? 'pending' : 'reusable'} t={t} /><span className="vc-analysis-scope-option-hint">{t('analysisScopePendingHint')}</span></Button>
            <Button variant="ghost" className="vc-analysis-scope-option" data-preferred={analysisPreference === 'all'} aria-describedby={`${scopeDescriptionId}-all`} aria-label={`${t(analysisScope === 'all' ? 'analysisAllAgain' : 'analysisSelectedAgain')} ${analysisPlan.total}`} disabled={analysisStarting || analysisDisabled || analysisPlan.total === 0} aria-busy={analysisStartMode === 'all' || undefined} onClick={() => { void launchAnalysis(analysisPlan, 'all') }}><span className="vc-analysis-scope-option-top">{analysisStartMode === 'all' ? <StateDot state="ongoing" /> : <ui.IconRefreshOutlineRegular size={18} />}</span><strong className="vc-analysis-scope-option-title">{t(analysisScope === 'all' ? 'analysisAllAgain' : 'analysisSelectedAgain')}</strong><span className="vc-analysis-scope-option-count"><strong>{analysisPlan.total}</strong> {t('analysisScopeImages')}</span><AnalysisScopeRoles id={`${scopeDescriptionId}-all`} plan={analysisPlan} scope="all" t={t} /><span className="vc-analysis-scope-option-hint">{t('analysisScopeAllHint')}</span></Button>
          </div>
        </div>}
      </Modal>
      {galleryOpen && <GalleryReferenceDialog scopeSessionId={scopeSessionId} task={task} config={snapshot.configuration} style={style} role={role} actions={actions} t={t} onClose={() => setGalleryOpen(false)} onManageAccounts={() => { setGalleryOpen(false); openGallerySettings() }} />}
      <Modal open={pathOpen} onClose={() => { if (!busy) setPathOpen(false) }} title={t('referenceByPath')} closeLabel={t('close')} className="vc-dialog vc-create-modal vc-path-modal">
        <form className="vc-create-form" onSubmit={event => { event.preventDefault(); addPath() }}>
          <label>{t('pathKind')}<SelectField label={t('pathKind')} value={pathKind} disabled={busy} options={[{ value: 'folder', label: t('folderPath') }, { value: 'file', label: t('imagePath') }]} onChange={value => setPathKind(value as 'file' | 'folder')} /></label>
          <label>{t('originalPath')}<Input data-modal-autofocus value={sourcePath} placeholder={t('pathHint')} disabled={busy} onChange={event => setSourcePath(event.target.value)} /></label>
          <p>{t('localReferenceHint')}</p>{pathError && <p role="alert">{pathError}</p>}
          <div className="vc-row"><Button type="submit" variant="primary" disabled={busy || !sourcePath.trim()}>{t(busy ? 'busy' : 'addLocalReference')}</Button></div>
        </form>
      </Modal>
    </div>
  }

  function Workbench({ useWorkbench, useVisionModels, useDatasets, useLaunches, useSearchBatches, useScheduledPipeline, actions, t, welcomeImage, logoImage, renderFactorySlot }: WorkbenchProps) {
    const [storageOpen, setStorageOpen] = React.useState(false)
    const [previewRefresh, setPreviewRefresh] = React.useState(0)
    const selectWorkbench = React.useMemo(createWorkbenchSelector, [])
    const state = useWorkbench(selectWorkbench), snapshot = state.snapshot
    const launchesState = useLaunches(value => value)
    const scheduledPipelineState = useScheduledPipeline ? useScheduledPipeline(value => value) : null
    const executionView = state.workspace === 'tasks'
    const setExecutionView = (value: boolean) => actions.selectWorkspace(value ? 'tasks' : 'styles')
    const [libraryView, setLibraryView] = React.useState<'references' | 'datasets'>('references')
    const workspaceView = executionView ? 'execution' : libraryView
    const setWorkspaceView = (value: 'references' | 'execution' | 'datasets') => { if (value !== 'execution') setLibraryView(value); setExecutionView(value === 'execution') }
    const [taskForm, setTaskForm] = React.useState<{ serial: number; imageVersionId?: string; browsingDatasets?: boolean; wallpaper?: boolean; briefSupplement?: string; canvas?: boolean } | null>(null)
    const [canvasAction, setCanvasAction] = React.useState<{ serial: number; kind: 'references' | 'profile' } | undefined>(undefined)
    const [canvasDatasets, setCanvasDatasets] = React.useState(false), [canvasTask, setCanvasTask] = React.useState<{ runId: string; sessionId?: string | undefined } | null>(null)
    const searchTrigger = React.useRef<HTMLButtonElement>(null)
    const [analysisRequest, setAnalysisRequest] = React.useState<{ styleId: string; serial: number } | null>(null)
    const taskTarget = state.taskTarget ?? null
    const directScope = snapshot?.ownerScopeId ?? 'uninitialized'
    const [directSelection, setDirectSelection] = React.useState(() => ({ scope: directScope, value: directCropVisible(directScope) }))
    const directOpen = directSelection.scope === directScope ? directSelection.value : directCropVisible(directScope)
    const showDirect = (value: boolean) => {
      try { window.localStorage.setItem(directCropWorkspaceKey(directScope), value ? 'direct' : 'workbench') } catch (failure) { /* Task storage is independent of optional location preferences. */ }
      setDirectSelection({ scope: directScope, value }); actions.directView?.(value)
    }
    React.useEffect(() => { actions.directView?.(directOpen) }, [directOpen, actions])
    React.useEffect(() => { if (taskTarget) showDirect(false) }, [taskTarget])
    const [tabSelection, setTabSelection] = React.useState<{ target: typeof taskTarget; value: 'workbench' | 'settings' }>({ target: taskTarget, value: 'workbench' })
    const tab = tabSelection.target === taskTarget ? tabSelection.value : 'workbench'
    const setTab = (value: 'workbench' | 'settings') => setTabSelection({ target: taskTarget, value })
    const [settingsPanel, setSettingsPanel] = React.useState<'vision' | 'source' | 'image'>('vision')
    const [name, setName] = React.useState(''), [error, setError] = React.useState(''), [working, setWorking] = React.useState(false)
    const [createOpen, setCreateOpen] = React.useState(false)
    const [renameTarget, setRenameTarget] = React.useState<{ styleId: string; revision: number; operationId: string } | null>(null)
    const [renameName, setRenameName] = React.useState(''), [renameError, setRenameError] = React.useState('')
    const [deleteTarget, setDeleteTarget] = React.useState<{ kind: 'single' | 'all'; targets: Pick<StyleView, 'styleId' | 'name' | 'revision'>[]; operationId: string } | null>(null)
    const [deleteError, setDeleteError] = React.useState('')
    const [deleteProgress, setDeleteProgress] = React.useState(0)
    const [collectionOpen, setCollectionOpen] = React.useState(false)
    const [moreMenuOpen, setMoreMenuOpen] = React.useState(false)
    const [tasksOpen, setTasksOpen] = React.useState(false)
    const [executionSelection, setExecutionSelection] = React.useState<{ scope: string; value: ExecutionNavigation } | null>(null)
    const [workflowLocation, setWorkflowLocation] = React.useState<{ scope: string; value: WorkflowLocation } | null>(null)
    const [taskSelection, setTaskSelection] = React.useState({ styleId: state.styleId, runId: '' })
    const [imageSearch, setImageSearch] = React.useState({ styleId: state.styleId, value: '' })
    // 顶部搜索归属当前素材集，切换时先屏蔽旧条件，再清空本地输入。
    const query = imageSearch.styleId === state.styleId ? imageSearch.value : ''
    React.useEffect(() => { setImageSearch({ styleId: state.styleId, value: '' }) }, [state.styleId])
    const viewId = React.useId()
    const report = (work: () => Promise<unknown>) => {
      if (working) return
      setWorking(true); setError('')
      void work().catch((failure: unknown) => {
        if (failure && typeof failure === 'object' && 'code' in failure && typeof failure.code === 'string') setError(`${t('error')} (${failure.code})`)
        else setError(failure instanceof Error && failure.message === 'import-limit' ? t('importLimit') : t('error'))
      }).finally(() => setWorking(false))
    }
    const editingStyleId = taskTarget ? snapshot?.runs.find(run => run.runId === taskTarget.runId)?.styleId : state.styleId
    const style = snapshot?.styles.find(item => item.styleId === editingStyleId && !item.archived)
    const styles = snapshot?.styles.filter(item => !item.archived) ?? []
    const workflowStyle = snapshot?.styles.find(item => item.styleId === (editingStyleId || state.styleId))
    const activeStyle = style ?? workflowStyle
    const collectionPreview = activeStyle && snapshot?.images.find(image => image.referenceId && activeStyle.referenceIds.includes(image.referenceId))
    const canSearch = !!style?.modelProfile
    const referenceTask = state.galleryTasks.find(task => task.styleId === state.styleId)
    const referencing = !!referenceTask && galleryTaskActive(referenceTask.status)
    const headerAnalysis = state.analysisTasks.find(task => task.styleId === state.styleId && analysisActive(task.status)) ?? (style?.analysis && analysisActive(style.analysis.status) ? style.analysis : undefined)
    const headerAnalysisPhase = headerAnalysis && (headerAnalysis.status === 'pausing' ? t('pausing') : headerAnalysis.status === 'cancelling' ? t('cancelling') : 'phase' in headerAnalysis ? analysisPhaseLabel(t, headerAnalysis.phase) : t('busy'))
    const currentAnalysisRun = snapshot?.runs.find(run => run.runId === style?.analysis?.runId)
    // 任务面板默认跟随当前素材集，手动选择仅在该素材集内保留。
    const selectedRun = executionView ? snapshot?.runs.find(run => run.runId === state.runId && (run.kind === 'search' || run.kind === 'crop') && (!!taskTarget || !run.styleId || run.styleId === state.styleId)) : snapshot?.runs.find(run => run.runId === (taskSelection.styleId === state.styleId ? taskSelection.runId : '')) ?? currentAnalysisRun ?? snapshot?.runs.find(run => run.runId === state.runId && (run.kind !== 'analyze' || run.styleId === state.styleId))
    const historyRuns = snapshot?.runs.filter(run => (!run.styleId || run.styleId === state.styleId) && (run.kind !== 'analyze' || run.styleId === state.styleId || run.runId === style?.analysis?.runId)).slice().reverse() ?? []
    const orderedRuns = currentAnalysisRun ? [currentAnalysisRun, ...historyRuns.filter(run => run.runId !== currentAnalysisRun.runId)] : historyRuns
    const displayedRuns = taskTarget ? selectedRun ? [selectedRun] : [] : executionView ? orderedRuns.filter(run => (run.kind === 'search' || run.kind === 'crop') && (run.runId === state.runId || !run.styleId || run.styleId === state.styleId)) : orderedRuns
    const historyWithoutCollection = !!taskTarget && !style
    const navigationScope = JSON.stringify([editingStyleId || state.styleId, state.scopeSessionId, taskTarget?.runId ?? ''])
    const navigation: ExecutionNavigation = executionSelection?.scope === navigationScope ? executionSelection.value : { view: taskTarget ? 'results' : 'canvas', sourceRunId: workflowSourceRunId(selectedRun), runId: selectedRun?.wallpaperTask ? selectedRun.runId : undefined, serial: 0 }
    const [mountedCanvasScope, setMountedCanvasScope] = React.useState('')
    React.useEffect(() => {
      if (useSearchBatches && actions.batches && workflowStyle && navigation.view !== 'results' && mountedCanvasScope !== navigationScope) {
        setMountedCanvasScope(navigationScope)
      }
    }, [useSearchBatches, actions.batches, workflowStyle, navigation.view, mountedCanvasScope, navigationScope])
    const keepCanvasMounted = !!useSearchBatches && !!actions.batches && !!workflowStyle && (navigation.view !== 'results' || mountedCanvasScope === navigationScope)
    const navigationTaskId = navigation.view === 'results' ? selectedRun?.runId : navigation.runId
    const location = workflowLocation?.scope === navigationScope ? workflowLocation.value : undefined
    const breadcrumbSourceId = navigation.sourceRunId === '' ? undefined : navigation.sourceRunId ?? location?.sourceRunId
    const breadcrumbBatchId = breadcrumbSourceId && (workflowSourceRunId(selectedRun) === breadcrumbSourceId ? selectedRun?.launchId ?? breadcrumbSourceId : breadcrumbSourceId)
    const canvasAvailable = !!workflowStyle && !!useSearchBatches && !!actions.batches && (!taskTarget || !!selectedRun && (!selectedRun.wallpaperTask || !!workflowSourceRunId(selectedRun)))
    const hasAnyExecutionBatch = !!selectedRun || !!location?.sourceRunId || !!navigation.sourceRunId || (snapshot?.runs.some(run => run.styleId === workflowStyle?.styleId && (run.kind === 'search' || run.kind === 'crop')) ?? false)
    const imageAvailable = canvasAvailable && (navigation.view === 'results' ? !!selectedRun : hasAnyExecutionBatch)
    const navigateExecution = (value: Omit<ExecutionNavigation, 'serial'>) => {
      setExecutionSelection(current => ({ scope: navigationScope, value: { ...value, serial: (current?.value.serial ?? 0) + 1 } }))
    }
    const receiveWorkflowLocation = React.useCallback((value: WorkflowLocation) => {
      setWorkflowLocation(current => current?.scope === navigationScope && JSON.stringify(current.value) === JSON.stringify(value) ? current : { scope: navigationScope, value })
      setExecutionSelection(current => current?.scope === navigationScope && current.value.sourceRunId !== undefined ? current : { scope: navigationScope, value: { ...(current?.scope === navigationScope ? current.value : { view: 'canvas' as const, serial: 0 }), sourceRunId: value.sourceRunId } })
    }, [navigationScope])
    const chooseExecutionView = (view: ExecutionNavigation['view']) => {
      if (view === navigation.view) return
      const sourceRunId = navigation.view === 'results' ? workflowSourceRunId(selectedRun) : navigation.sourceRunId === '' ? location?.sourceRunId : navigation.sourceRunId ?? location?.sourceRunId
      if (view === 'results') {
        navigateExecution({ view, sourceRunId, imageVersionId: location?.imageVersionId, runId: location && location.runId !== sourceRunId ? location.runId : undefined })
        if (location && location.runId !== selectedRun?.runId) {
          const knownRun = snapshot?.runs.some(run => run.runId === location.runId) ?? false
          if (knownRun) { setTaskSelection({ styleId: state.styleId, runId: location.runId }); actions.selectRun(location.runId) }
          else report(() => actions.openTask(location.runId, location.sessionId ?? (state.scopeSessionId || undefined)))
        }
        return
      }
      const runId = navigation.view === 'results' ? (selectedRun?.wallpaperTask && sourceRunId ? selectedRun.runId : undefined) : navigation.runId
      const imageVersionId = navigation.view === 'results' ? selectedRun?.results[0]?.workflowImageVersionId : navigation.imageVersionId ?? location?.imageVersionId
      navigateExecution({ view, sourceRunId, runId, ...(view === 'image' ? { imageVersionId } : {}) })
    }
    const requestReanalysis = (styleId: string) => {
      if (executionView && styleId === state.styleId) { actions.closeAnalysis(); setAnalysisRequest({ styleId, serial: Date.now() }); return }
      actions.closeAnalysis(); if (state.scopeSessionId) actions.closeSession(); actions.selectStyle(styleId); actions.selectWorkspace('styles')
      setTab('workbench'); setWorkspaceView('references'); setAnalysisRequest({ styleId, serial: Date.now() })
    }
    const startSearch = () => { searchTrigger.current?.focus({ preventScroll: true }); setTaskForm(current => current?.browsingDatasets ? { ...current, browsingDatasets: false } : { serial: Date.now(), canvas: true }) }
    const canvasSearch = (briefSupplement?: string) => setTaskForm({ serial: Date.now(), canvas: true, ...(briefSupplement ? { briefSupplement } : {}) })
    const canvasAnalyze = () => { if (style) setAnalysisRequest({ styleId: style.styleId, serial: Date.now() }) }
    const canvasDataset = (datasetId?: string) => { if (datasetId) void actions.datasets.open(datasetId); else actions.datasets.closeDetail(); setCanvasDatasets(true) }
    const canvasOpenTask = async (runId: string, sessionId?: string) => { setCanvasTask({ runId, sessionId }) }
    React.useEffect(() => { setCanvasDatasets(false); setCanvasTask(null); setCanvasAction(undefined) }, [state.styleId])
    // 引导按钮会随页面切换卸载；先将焦点交回仍保留的参考标签。
    const showReferences = () => { if (executionView && style) { setCanvasAction({ kind: 'references', serial: Date.now() }); return }; document.getElementById(`${viewId}-references-tab`)?.focus({ preventScroll: true }); setWorkspaceView('references') }
    const loadedReferences = style && snapshot ? filterReferences(snapshot.images, style, '', 'all').length : 0
    const activeTasks = snapshot?.runs.filter(run => ['created', 'running', 'pausing', 'cancelling'].includes(run.status)).length ?? 0
    const createCollection = () => report(async () => {
      const result = await actions.execute('style-create', { operationId: id(), name: name.trim() })
      actions.selectStyle(resultId(result)); actions.selectWorkspace('styles'); setName(''); setTab('workbench'); setCreateOpen(false)
    })
    const deleteCollection = () => {
      if (!deleteTarget) return
      const target = deleteTarget
      report(async () => {
        setDeleteError(''); setDeleteProgress(0)
        const result = await archiveCollections(actions, target.targets, target.operationId, setDeleteProgress)
        if (result.status === 'completed') {
          setDeleteTarget(null); setDeleteError('')
        } else setDeleteError(`${result.failedName} · ${t(result.conflict ? 'deleteCollectionChanged' : 'deleteCollectionFailed')}`)
      })
    }
    const renameCollection = async () => {
      if (!renameTarget || working || !renameName.trim()) return
      setWorking(true); setRenameError('')
      try {
        await actions.execute('style-rename', { operationId: renameTarget.operationId, styleId: renameTarget.styleId, expectedRevision: renameTarget.revision, name: renameName.trim() })
        setRenameTarget(null)
      } catch (failure) {
        setRenameError(t(failure && typeof failure === 'object' && 'code' in failure && failure.code === 'revision-conflict' ? 'renameCollectionChanged' : 'renameCollectionFailed'))
      } finally { setWorking(false) }
    }
    const activeRunStatuses = ['created', 'running', 'pausing', 'cancelling']
    const styleBusy = (item: StyleView) => (
      state.galleryTasks.some(task => task.styleId === item.styleId && galleryTaskActive(task.status))
      || state.analysisTasks.some(task => task.styleId === item.styleId && analysisActive(task.status))
      || !!item.analysis && analysisActive(item.analysis.status)
      || snapshot?.runs.some(run => run.styleId === item.styleId && activeRunStatuses.includes(run.status)) === true
      || launchesState.entries.some(entry => entry.input.modelProfileId === item.modelProfile?.id && (
        entry.status === 'working'
        || entry.status === 'accepted' && (!entry.runStatus || activeRunStatuses.includes(entry.runStatus))
        || !!entry.wallpaper && activeRunStatuses.includes(entry.wallpaper.status)
      ))
      || scheduledPipelineState?.value?.entries.some(entry => entry.status === 'running' && entry.items.some(row => row.styleId === item.styleId && ['importing', 'analyzing', 'searching', 'cropping'].includes(row.stage))) === true
    )
    const lastShellRef = React.useRef<{ style: typeof style; activeStyle: typeof activeStyle; collectionPreview: typeof collectionPreview; visionConfigured: boolean } | null>(null)
    if (snapshot) lastShellRef.current = { style, activeStyle, collectionPreview, visionConfigured: snapshot.configuration.visionConfigured }
    const shellTransition = !snapshot && (state.loading || state.runLoading) && (!!taskTarget || executionView && navigation.view === 'results') && !!lastShellRef.current
    const headerSnapshot = snapshot ?? (shellTransition ? { configuration: { visionConfigured: lastShellRef.current!.visionConfigured } } : null)
    const headerStyle = style ?? (shellTransition ? lastShellRef.current!.style : undefined)
    const headerActiveStyle = activeStyle ?? (shellTransition ? lastShellRef.current!.activeStyle : undefined)
    const headerPreview = collectionPreview ?? (shellTransition ? lastShellRef.current!.collectionPreview : undefined)
    if (directOpen && snapshot && actions.directCrop && actions.directScope) return <div className="vc-page-frame"><section className="vc-workbench"><DirectCropPage configuration={snapshot.configuration} actions={actions} t={t} renderFactorySlot={renderFactorySlot} onBack={() => { showDirect(false); setExecutionView(true) }} onManageAccounts={() => { showDirect(false); setSettingsPanel('source'); setTab('settings') }} /></section></div>
    return <div className="vc-page-frame"><section className="vc-workbench" data-welcome={!!snapshot && !style && !taskTarget && tab !== 'settings'} aria-label={t('title')} aria-busy={working || state.loading}>
      <header className="vc-pagebar"><div className="vc-collection-context"><Menu className="vc-collection-picker" listClassName="vc-menu" open={collectionOpen} onClose={() => setCollectionOpen(false)} portal autoFocus
        selectedId={style ? `style:${style.styleId}` : undefined}
        items={styles.map(item => { const task = state.galleryTasks.find(task => task.styleId === item.styleId && galleryTaskActive(task.status)); const analysis = state.analysisTasks.find(task => task.styleId === item.styleId && analysisActive(task.status)); const busy = styleBusy(item); return { id: `style:${item.styleId}`, label: <span className="vc-collection-task-label"><ui.TextShimmer active={busy}>{item.name}</ui.TextShimmer>{(task || analysis) && <><StateDot state="ongoing" /><small>{task ? `${galleryTaskProgress(task).referenced} / ${task.total}` : `${analysis!.observed} / ${analysis!.total}`}</small></>}</span> } })}
        footer={[{ id: 'create-collection', label: t('create'), icon: <ui.IconPlusOutlineRegular size={14} />, disabled: working || !snapshot },
          ...(style ? [{ id: 'rename-collection', label: t('renameCollection'), icon: <ui.IconEditOutlineRegular size={14} />, disabled: working || referencing }] : []),
          ...(style ? [{ id: 'delete-collection', label: t('deleteCurrentCollection'), icon: <ui.IconTrashOutlineRegular size={14} />, danger: true, disabled: working || referencing || !!style.analysis && analysisActive(style.analysis.status) }] : []),
          { id: 'delete-all-collections', label: t('deleteAllCollections'), icon: <ui.IconTrashOutlineRegular size={14} />, danger: true, disabled: working || !styles.length || state.galleryTasks.some(task => galleryTaskActive(task.status)) || state.analysisTasks.some(task => analysisActive(task.status)) }]}
        onSelect={value => {
          setCollectionOpen(false)
          if (value === 'create-collection') { setError(''); setCreateOpen(true) }
          else if (value === 'rename-collection' && style) { setRenameError(''); setRenameName(style.name); setRenameTarget({ styleId: style.styleId, revision: style.revision, operationId: id() }) }
          else if (value === 'delete-collection' && style) { setDeleteError(''); setDeleteProgress(0); setDeleteTarget({ kind: 'single', targets: [{ styleId: style.styleId, name: style.name, revision: style.revision }], operationId: id() }) }
          else if (value === 'delete-all-collections') { setDeleteError(''); setDeleteProgress(0); setDeleteTarget({ kind: 'all', targets: styles.map(item => ({ styleId: item.styleId, name: item.name, revision: item.revision })), operationId: id() }) }
          else { actions.selectStyle(value.slice('style:'.length)); setTab('workbench') }
        }}
        anchor={<Button className="vc-collection-trigger" variant="ghost" disabled={!snapshot} aria-label={t('chooseCollection')} aria-haspopup="menu" aria-expanded={collectionOpen}
          onClick={() => setCollectionOpen(value => !value)} onKeyDown={event => { if (!collectionOpen && event.key === 'ArrowDown') { event.preventDefault(); setCollectionOpen(true) } }}>
          <img className={headerPreview ? 'vc-collection-preview' : 'vc-collection-logo'} src={headerPreview ? resource(headerPreview.thumbnailPath ?? headerPreview.previewPath) : logoImage} onError={event => { if (event.currentTarget.src !== logoImage) event.currentTarget.src = logoImage }} alt="" width={32} height={32} draggable={false} /><span className="vc-collection-copy"><ui.TextShimmer active={!!headerActiveStyle && styleBusy(headerActiveStyle)} className="vc-collection-name">{headerActiveStyle?.name ?? t('styles')}</ui.TextShimmer>{headerActiveStyle?.modelProfile && <span className="vc-collection-meta">v{headerActiveStyle.modelProfile.revision}</span>}</span><ui.IconChevronDownOutlineRegular size={12} />
        </Button>} />
        {headerActiveStyle?.archived && <Tag tone="neutral">{t('workflowArchivedCollection')}</Tag>}
        {headerActiveStyle?.releases.length ? <div className="vc-context-meta"><Tag>{headerActiveStyle.releases.at(-1)?.label}</Tag></div> : null}
        {state.scopeSessionId && <Tag tone="info">{t('taskSession')}</Tag>}
        {headerActiveStyle && tab === 'workbench' && headerAnalysis && ( <Button size="sm" variant="ghost" className="vc-search-launch-trigger vc-analysis-header" aria-label={`${t('analysisProcess')} · ${headerAnalysisPhase} · ${headerAnalysis.observed} / ${headerAnalysis.total}`} onClick={() => actions.openAnalysis(headerAnalysis.runId)}><StateDot state="ongoing" /><span className="vc-search-launch-trigger-label">{t('analysisProcess')}</span><span className="vc-search-launch-trigger-state" aria-live="polite">{headerAnalysisPhase}</span><small>{headerAnalysis.observed} / {headerAnalysis.total}</small><ui.IconChevronRightOutlineRegular size={12} /></Button>)}</div>
        {headerSnapshot && (headerActiveStyle ? <>
          <SegmentedTabs className="vc-primary-tabs" variant="underline" label={t('workbench')} value={tab === 'settings' ? '' : workspaceView} onChange={value => { if (!value) return; setTab('workbench'); setWorkspaceView(value); if (value === 'execution') { const run = orderedRuns.find(item => (item.kind === 'search' || item.kind === 'crop') && item.styleId === headerActiveStyle.styleId); if (run) actions.selectRun(run.runId) } }} items={[{ value: 'references', label: t('referencesView'), disabled: !!headerActiveStyle.archived || !snapshot, id: `${viewId}-references-tab`, panelId: `${viewId}-references` }, { value: 'datasets', label: t('datasets'), disabled: !!headerActiveStyle.archived || !snapshot, id: `${viewId}-datasets-tab`, panelId: `${viewId}-datasets` }, { value: 'execution', label: t('execution'), id: `${viewId}-execution-tab`, panelId: `${viewId}-execution` }]} />
          <div className="vc-command-actions">
            {!headerActiveStyle.archived && <Button ref={searchTrigger} size="sm" variant="primary" className="vc-toolbar-action vc-find-action" disabled={!snapshot || !headerActiveStyle.modelProfile} onClick={() => { if (tab !== 'workbench') setTab('workbench'); if (executionView) canvasSearch(); else startSearch() }}><ui.IconSearchOutlineRegular size={14} /><span>{t('newTask')}</span></Button>}
            {actions.directCrop && <Button size="sm" variant="outline" className="vc-direct-crop-action" disabled={!snapshot} onClick={() => showDirect(true)}><ui.IconEditOutlineRegular size={14} /><span>{t('directCrop')}</span></Button>}
            <Button size="sm" variant={tab === 'settings' ? 'outline' : 'ghost'} className="vc-settings-toggle" disabled={!snapshot} aria-pressed={tab === 'settings'} onClick={() => setTab(tab === 'settings' ? 'workbench' : 'settings')}><ui.IconSettingsOutlineRegular size={14} /><span>{t('settingsShort')}</span></Button>
            <Menu className="vc-more-menu" listClassName="vc-menu" open={moreMenuOpen} onClose={() => setMoreMenuOpen(false)} portal autoFocus items={[
              ...(actions.directCrop ? [{ id: 'storage', label: t('imageStorageTitle'), icon: <ui.IconFolderOpenOutlineRegular size={14} /> }] : []),
              { id: 'refresh', label: t('refresh'), icon: <ui.IconRefreshOutlineRegular size={14} /> },
              { type: 'separator', id: 'vision-sep' },
              { type: 'label', id: 'vision-status', text: `${t('vision')} · ${t(headerSnapshot.configuration.visionConfigured ? 'configured' : 'unconfigured')}` },
            ]} onSelect={value => {
              setMoreMenuOpen(false)
              if (value === 'storage') setStorageOpen(true)
              else if (value === 'refresh') { setPreviewRefresh(v => v + 1); report(actions.reload) }
            }} anchor={<Button size="sm" variant="outline" className="vc-command-more-btn" disabled={!snapshot} aria-label={t('moreActions')} aria-haspopup="menu" aria-expanded={moreMenuOpen} onClick={() => setMoreMenuOpen(value => !value)}><span aria-hidden="true">⋯</span></Button>} />
          </div>
        </> : <>
          <SegmentedTabs className="vc-primary-tabs" variant="underline" label={t('title')} value={tab} onChange={setTab}
            items={[{ value: 'workbench', label: t('workbench'), id: `${viewId}-workbench-tab`, panelId: `${viewId}-workbench` }, { value: 'settings', label: t('modelSettings'), id: `${viewId}-settings-tab`, panelId: `${viewId}-settings` }]} />
          <div className="vc-command-actions">{actions.directCrop && <Button variant="outline" disabled={!snapshot} onClick={() => setStorageOpen(true)}><ui.IconFolderOpenOutlineRegular size={14} />{t('imageStorageTitle')}</Button>}{actions.directCrop && !headerActiveStyle && <Button variant="outline" disabled={!snapshot} onClick={() => showDirect(true)}>{t('directCrop')}</Button>}<span className="vc-model-state"><StateDot state={headerSnapshot.configuration.visionConfigured ? 'done' : 'idle'} />{t('vision')} · {t(headerSnapshot.configuration.visionConfigured ? 'configured' : 'unconfigured')}</span><Button variant="ghost" disabled={working || !snapshot} onClick={() => { setPreviewRefresh(value => value + 1); report(actions.reload) }}><ui.IconRefreshOutlineRegular size={16} />{t('refresh')}</Button></div>
        </>)}
      </header>
      <main className={`vc-main${(headerStyle || historyWithoutCollection || shellTransition) && tab === 'workbench' ? ' vc-main-workspace' : ''}`}>
        {(error || state.error) && <div className="vc-notice" role="alert">{error || `${t('error')} (${state.error?.code})`}<Button size="sm" onClick={() => report(actions.reload)}>{t('retry')}</Button></div>}
        {state.galleryTaskError && <div className="vc-notice" role="alert">{t('galleryConnectionError')}</div>}
        {!snapshot && (shellTransition ? <div className="vc-workbench-panel" id={`${viewId}-workbench`} role="tabpanel" aria-labelledby={`${viewId}-workbench-tab`}><div className="vc-history-region" data-execution="true" id={`${viewId}-execution`} role="tabpanel" aria-labelledby={`${viewId}-execution-tab`}><WorkflowNavigation viewId={viewId} view="results" collectionName={headerActiveStyle?.name ?? t('taskLibrary')} archived={!!headerActiveStyle?.archived} batchId={breadcrumbBatchId} taskId={taskTarget?.runId ?? navigationTaskId} image={undefined} canvasAvailable resultsAvailable imageAvailable={false} t={t} onOverview={() => { actions.closeSession(); navigateExecution({ view: 'canvas', sourceRunId: '' }) }} onBatch={() => { actions.closeSession(); chooseExecutionView('canvas') }} onViewChange={view => { if (view === 'canvas') actions.closeSession(); chooseExecutionView(view) }} /><div className="vc-task-panel vc-execution-panel" id={viewId + '-execution-content'} role="tabpanel" aria-labelledby={viewId + '-results-view'}><div className="vc-search-batch-detail"><TaskResultsSkeleton t={t} /></div></div></div></div> : taskTarget ? <TaskPending target={taskTarget.runId} loading={state.loading || state.runLoading} errorCode={state.error?.code ?? state.runError?.code} t={t} onRetry={() => report(() => actions.openTask(taskTarget.runId, state.scopeSessionId || undefined))} /> : state.loading && executionView ? <div className="vc-search-batches" aria-busy="true"><div className="vc-search-batches-scroll"><BatchSkeleton label={t('taskBatchLoading')} /></div></div> : <div className="vc-empty">{state.loading ? <StateDot state="ongoing" /> : <Button onClick={() => report(actions.reload)}>{t('retry')}</Button>}</div>)}
        {/* 参考区保留草稿和筛选；任务折叠区按 Tab 重建，避免退出动画保留另一页内容。 */}
        {snapshot && <>
          <div className={style || historyWithoutCollection ? 'vc-workbench-panel' : undefined} id={`${viewId}-workbench`} role="tabpanel" aria-labelledby={`${viewId}-workbench-tab`} hidden={tab !== 'workbench'}>{style ? <StyleEditor canvasAction={canvasAction} useDatasets={useDatasets} onDirectCrop={actions.directCrop ? () => showDirect(true) : undefined} onSearch={executionView ? () => canvasSearch() : startSearch} canSearch={canSearch} hasRecoverableRun={!!selectedRun && ['created', 'running', 'pausing', 'paused', 'interrupted'].includes(selectedRun.status)} scopeSessionId={state.scopeSessionId} searchTrigger={searchTrigger} pendingStart={state.pending.includes(`analysis:${style.styleId}`)} analysisRequest={analysisRequest?.styleId === style.styleId ? analysisRequest.serial : undefined} onAnalysisRequestHandled={() => setAnalysisRequest(null)} key={style.styleId} task={referenceTask} referencePage={state.referencePages[style.styleId]} previewRefresh={previewRefresh} style={style} snapshot={snapshot} actions={actions} t={t} report={report} busy={working} query={query} onQuery={value => setImageSearch({ styleId: state.styleId, value })} clearQuery={() => setImageSearch({ styleId: state.styleId, value: '' })} openGallerySettings={() => { setSettingsPanel('source'); setTab('settings') }} workspaceView={workspaceView} viewId={viewId} onViewChange={value => { setWorkspaceView(value); if (value === 'execution') { const run = orderedRuns.find(item => (item.kind === 'search' || item.kind === 'crop') && item.styleId === state.styleId); if (run) actions.selectRun(run.runId) } }} />
            : historyWithoutCollection ? null : <section className="vc-welcome"><img className="vc-welcome-art" src={welcomeImage} alt="" width={558} height={242} decoding="async" /><h2>{t('welcomeTitle')}</h2><p>{t('welcomeHint')}</p><Button variant="primary" className="vc-primary-action vc-welcome-create" disabled={working} onClick={() => { setError(''); setCreateOpen(true) }}><ui.IconPlusOutlineRegular size={18} />{t('createCollectionAction')}</Button><small>{t('welcomeFormats')}</small></section>}
        {(historyWithoutCollection || style && workspaceView !== 'datasets' && (snapshot.runs.length > 0 || !!style.referenceIds.length || executionView)) && (executionView
          ? <div className="vc-history-region" data-execution="true" id={`${viewId}-execution`} role="tabpanel" aria-labelledby={`${viewId}-execution-tab`}><WorkflowNavigation batchPickerId={navigation.view === 'canvas' ? viewId + '-batch-picker' : undefined} actionsId={navigation.view !== 'results' ? viewId + '-execution-actions' : undefined} viewId={viewId} view={navigation.view} collectionName={workflowStyle?.name ?? t('taskLibrary')} archived={!!workflowStyle?.archived} batchId={breadcrumbBatchId} taskId={navigationTaskId} image={navigation.view === 'image' && location && (!navigation.imageVersionId || navigation.imageVersionId === location.imageVersionId) ? { index: location.imageIndex, total: location.imageCount } : undefined} canvasAvailable={canvasAvailable} resultsAvailable={navigation.view === 'results' || !!location || canvasAvailable} imageAvailable={imageAvailable} t={t} onOverview={() => navigateExecution({ view: 'canvas', sourceRunId: '' })} onBatch={() => chooseExecutionView('canvas')} onViewChange={chooseExecutionView} /><div className="vc-task-panel vc-execution-panel" id={viewId + '-execution-content'} role="tabpanel" aria-labelledby={viewId + (navigation.view === 'results' ? '-results-view' : navigation.view === 'image' ? '-image-view' : '-canvas-view')}>{keepCanvasMounted && <div className="vc-execution-layer" hidden={navigation.view === 'results'}><SearchBatchResults navigation={navigation} onNavigate={navigateExecution} onLocation={receiveWorkflowLocation} styleId={workflowStyle.styleId} pageSize={snapshot.configuration.limits.pageSize} t={t} useBatches={useSearchBatches} actions={actions.batches!} onOpen={canvasOpenTask} workflow={{
                batchPickerId: navigation.view === 'canvas' ? viewId + '-batch-picker' : undefined, actionsTargetId: navigation.view !== 'results' ? viewId + '-execution-actions' : undefined, style: workflowStyle, useLaunches, launches: actions.launches, profileActions: actions, onProfile: () => setCanvasAction({ kind: 'profile', serial: Date.now() }), referencePage: state.referencePages[workflowStyle.styleId], referenceImages: filterReferences(snapshot.images, workflowStyle, '', 'all'), referenceTask,
                analysis: state.analysisTasks.find(task => task.styleId === workflowStyle.styleId && analysisActive(task.status)) ?? workflowStyle.analysis,
                busy: working, canSearch, useDatasets, ...(actions.wallpaper ? { wallpaper: actions.wallpaper } : {}), liveConversation: actions.liveConversation, batchSidebar: actions.batchSidebar, renderFactorySlot, pollIntervalMs: snapshot.configuration.limits.pollIntervalMs, onWallpaperSearch: canvasSearch,
                onReferences: () => setCanvasAction({ kind: 'references', serial: Date.now() }), onAnalyze: canvasAnalyze, onAnalysis: actions.openAnalysis,
                onDatasets: canvasDataset,
                onRefreshDatasets: () => { void actions.datasets.refresh() },
                onGenerateDataset: () => { const profile = workflowStyle.modelProfile; if (profile && !workflowStyle.archived) report(() => actions.datasets.start({ id: profile.id, styleId: workflowStyle.styleId, sampleScope: profile.options.some(option => option.enabled && isMatchingRule(option.rule)) ? 'all' : 'observations' })) },
                onOrganize: canvasAnalyze, onSearch: canvasSearch,
                onCrop: async (batch, imageId) => { await actions.loadRun(batch.runId); setTaskForm({ serial: Date.now(), imageVersionId: imageId }) },
              }} /></div>}{(navigation.view === 'results' || !keepCanvasMounted) && <div className="vc-search-batch-detail">{taskTarget && !selectedRun ? (state.runLoading && !state.runError ? <TaskResultsSkeleton t={t} /> : <TaskPending target={taskTarget.runId} loading={state.runLoading} errorCode={state.runError?.code} t={t} onRetry={() => { void actions.loadRun(taskTarget.runId, false, 'selected') }} />) : <TaskHistory fullHeight onSingleImage={canvasAvailable ? image => navigateExecution({ view: 'image', sourceRunId: workflowSourceRunId(selectedRun), runId: selectedRun?.wallpaperTask ? selectedRun.runId : undefined, imageVersionId: image.workflowImageVersionId }) : undefined} key={selectedRun?.runId} onStart={canSearch ? startSearch : undefined} onReferences={style ? showReferences : undefined} onCrop={style ? imageVersionId => setTaskForm({ serial: Date.now(), imageVersionId }) : undefined} runs={displayedRuns} selected={selectedRun} snapshot={snapshot} t={t} loading={state.runLoading} pending={state.pending} errorCode={state.runError?.code} actions={actions} onSelect={runId => { setTaskSelection({ styleId: state.styleId, runId }); actions.selectRun(runId) }} report={report} />}</div>}</div></div>
          : <div className="vc-history-region" data-execution="false"><DisclosureRow key="history" className="vc-task-section" rowClassName="vc-task-toggle" leadingClassName="vc-task-chevron" previewChevron={false} icon={<ui.IconChevronDownOutlineRegular size={14} />} title={t('taskHistory')} open={tasksOpen} expandable expandOnRowClick onToggle={() => setTasksOpen(value => !value)} headerAccessory={<span className="vc-task-meta"><span className="vc-task-count">{displayedRuns.length}</span>{activeTasks > 0 && <small><StateDot state="ongoing" />{t('running')} · {activeTasks}</small>}</span>}><div className="vc-task-panel"><TaskHistory onCrop={imageVersionId => setTaskForm({ serial: Date.now(), imageVersionId })} runs={displayedRuns} selected={selectedRun} snapshot={snapshot} t={t} loading={state.runLoading} pending={state.pending} errorCode={state.runError?.code} actions={actions} onSelect={runId => { setTaskSelection({ styleId: state.styleId, runId }); actions.selectRun(runId) }} report={report} />{style && <div className="vc-task-notes" role="note"><div className="vc-library-caption"><span>{t('loadedImages')} {loadedReferences} / {style.referenceIds.length}</span><span>{t('previewHint')}</span></div><p className="vc-task-analysis-note"><ui.IconSparkleRegular size={14} />{t('modelNotes')}</p></div>}</div></DisclosureRow></div>)}
          </div>
          <div id={`${viewId}-settings`} role="tabpanel" aria-labelledby={`${viewId}-settings-tab`} hidden={tab !== 'settings'}>{tab === 'settings' && <Configuration useVisionModels={useVisionModels} saving={state.configSaving} saveError={state.configError} config={snapshot.configuration} actions={actions} t={t} report={report} styles={styles} selectedStyleId={state.styleId} initialPanel={settingsPanel} openWorkbench={styleId => { actions.selectStyle(styleId); setTab('workbench') }} />}</div>
        </>}
      </main>
      {style && snapshot && canvasDatasets && executionView && <DatasetWorkspace useDatasets={useDatasets} actions={actions} t={t} dialog={{ onClose: () => setCanvasDatasets(false) }} currentProfile={style.modelProfile} canGenerate={!!style.modelProfile && !style.modelProfile.stale} onGenerate={() => { setCanvasDatasets(false); setCanvasAction({ kind: 'profile', serial: Date.now() }) }} onOrganize={() => { setCanvasDatasets(false); canvasAnalyze() }} canOrganize={!working && !!style.referenceIds.length && snapshot.configuration.visionConfigured && !analysisActive(style.analysis?.status ?? '') && !['paused', 'interrupted'].includes(style.analysis?.status ?? '')} />}
      {workflowStyle && canvasTask && actions.batches && <CanvasTaskDialog key={`${workflowStyle.styleId}:${canvasTask.runId}`} open={executionView} runId={canvasTask.runId} read={actions.batches.detail} pollMs={snapshot?.configuration.limits.pollIntervalMs ?? 2000} t={t} onClose={() => setCanvasTask(null)} onOpenResults={() => { const target = canvasTask; setCanvasTask(null); setExecutionSelection(null); report(() => actions.openTask(target.runId, target.sessionId ?? (state.scopeSessionId || undefined))) }} />}
      {taskForm && style && snapshot && (taskForm.imageVersionId ? <TaskDialog open={tab === 'workbench'} key={`${style.styleId}:${state.scopeSessionId}:${taskForm.serial}`} style={style} snapshot={snapshot} actions={actions} t={t} imageVersionId={taskForm.imageVersionId} onClose={() => setTaskForm(null)} onSettings={() => setTab('settings')} onStarted={runId => { setTaskForm(null); actions.selectRun(runId); setExecutionView(true) }} /> : <SearchLaunch.Dialog fresh={taskForm.canvas === true} stayOnCanvas={taskForm.canvas === true} briefSupplement={taskForm.briefSupplement} wallpaperInitial={taskForm.wallpaper === true} open={tab === 'workbench' && !taskForm.browsingDatasets} key={`${style.styleId}:${state.scopeSessionId}:${taskForm.serial}`} style={style} snapshot={snapshot} actions={actions.launches} useLaunches={useLaunches} t={t} onClose={() => setTaskForm(null)} onDatasets={datasetId => { if (executionView) canvasDataset(datasetId); else { setTaskForm(current => current ? { ...current, browsingDatasets: true } : null); setWorkspaceView('datasets'); if (datasetId) void actions.datasets.open(datasetId) } }} />)}
      <AnalysisDialogRegion useWorkbench={useWorkbench} actions={actions} t={t} renderFactorySlot={renderFactorySlot} onReanalyze={requestReanalysis} />
      {storageOpen && snapshot && actions.directCrop && <ImageStorageDialog configuration={snapshot.configuration} actions={actions} invoke={actions.directCrop} t={t} onClose={() => setStorageOpen(false)} onChanged={() => report(actions.reload)} />}
      <Modal open={createOpen} onClose={() => { if (!working) setCreateOpen(false) }} title={t('create')} closeLabel={t('close')} className="vc-dialog vc-create-modal"><CreateCollection name={name} onName={setName} onSubmit={createCollection} busy={working} error={error} t={t} /></Modal>
      <Modal open={!!renameTarget} onClose={() => { if (!working) setRenameTarget(null) }} title={t('renameCollection')} closeLabel={t('close')} className="vc-dialog vc-create-modal">
        <form className="vc-create-form" aria-busy={working || undefined} onSubmit={event => { event.preventDefault(); void renameCollection() }}>
          <label>{t('name')}<Input required data-modal-autofocus value={renameName} disabled={working} onChange={event => { setRenameName(event.target.value); setRenameError(''); setRenameTarget(current => current ? { ...current, operationId: id() } : null) }} /></label>
          {renameError && <p role="alert">{renameError}</p>}
          <Button variant="primary" type="submit" disabled={working || !renameName.trim()}>{working ? <StateDot state="ongoing" /> : <ui.IconEditOutlineRegular size={16} />}{t('renameCollection')}</Button>
        </form>
      </Modal>
      <Modal open={!!deleteTarget} onClose={() => { if (!working) setDeleteTarget(null) }} title={t(deleteTarget?.kind === 'all' ? 'deleteAllCollections' : 'deleteCollection')} closeLabel={t('close')} className="vc-dialog vc-delete-modal"
        footer={<div className="vc-dataset-actions"><Button variant="outline" disabled={working} onClick={() => setDeleteTarget(null)}>{t('cancel')}</Button><Button variant="primary" disabled={working || !deleteTarget?.targets.length} onClick={deleteCollection}>{working && <StateDot state="ongoing" />}{t(working ? 'busy' : deleteTarget?.kind === 'all' ? 'deleteAllCollections' : 'deleteCollection')}</Button></div>}>
        {deleteTarget?.kind === 'all' ? <><p>{t('deleteAllCollectionsHint')} <Tag>{deleteTarget.targets.length}</Tag></p><ul className="vc-delete-list">{deleteTarget.targets.map(item => <li key={item.styleId}>{item.name}</li>)}</ul></> : <p className="vc-delete-name">{deleteTarget?.targets[0]?.name}</p>}
        <p>{t('deleteCollectionHint')}</p>{!!deleteTarget && (working || deleteProgress > 0) && <p className="vc-delete-progress" role="status">{t('deleteCollectionsProgress')} {deleteProgress} / {deleteTarget.targets.length}</p>}{deleteError && <p className="vc-notice" role="alert">{deleteError}</p>}
      </Modal>
    </section></div>
  }
  return Workbench
}
