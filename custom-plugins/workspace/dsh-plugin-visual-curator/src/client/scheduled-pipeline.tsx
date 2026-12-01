/** @jsxRuntime classic */
/** @jsx React.createElement */
/** @jsxFrag React.Fragment */
/** S/A server-reference automation pipeline templates reuse the native schedule editor. */
import type { PropsRuntime, HostObservable, InjectFace } from '@deepseek-ai/dsh-client-ui-slots'
import type {} from '@deepseek-ai/dsh-client-ui-schedule/client'
import {
  isScheduledPipelinePrompt, readScheduledPipeline, scheduledPipelinePrompt, scheduledPipelineSchema,
  type ScheduledPipeline, type ScheduledPipelineItem, type ScheduledPipelineView,
} from '../shared/scheduled-pipeline.ts'
import type { ClientTransport } from './store.ts'
import type { WorkbenchText } from './workbench-locale.ts'
import { createSelectField } from './select-field.tsx'
import { imageModelsForRoute, imageRouteReady, type ImageOptions } from './image-sources.ts'
import type { ScheduledPipelineProgressState } from './scheduled-pipeline-progress.ts'
import {
  createScheduledPipelineOptionsCache, readRememberedScheduledPipeline, saveRememberedScheduledPipeline,
  type ScheduledPipelineLoadedOptions, type ScheduledPipelineOptionsCache,
} from './scheduled-pipeline-cache.ts'

type Injected = {
  invoke: ClientTransport['invoke']
  t: WorkbenchText
  openSession(id: string): void
  refreshScheduledPipeline(): void
  pipelineOptionsCache?: ScheduledPipelineOptionsCache
} & InjectFace<{ hooks: { scheduledPipelineProgress: HostObservable<ScheduledPipelineProgressState> } }>

/** Rating catalog and per-image selector rendered within the native template form. */
export interface ScheduledRatingsProps {
  invoke: ClientTransport['invoke']
  t: WorkbenchText
  selected: readonly ('S' | 'A')[]
  onToggle(grade: 'S' | 'A'): void
  selectedKeys: readonly string[]
  onSelectKeys(keys: string[], grades: ('S' | 'A')[]): void
}

/** @param input Candidate instruction editor. @returns Match token when this plugin owns the saved S/A pipeline template, or null to pass through the chain. */
export function selectScheduledPipeline(input: { value: string }): true | null { return isScheduledPipelinePrompt(input.value) ? true : null }
/** @param input Catalog task. @returns Match token when its business summary belongs to this plugin's S/A pipeline, or null to pass through the chain. */
export function selectScheduledPipelineSummary(input: Pick<PropsRuntime<'schedule.task.summary.content'>, 'task'>): true | null { return isScheduledPipelinePrompt(input.task.prompt) ? true : null }

/** @param t Localized workbench text getter. @param stage Pipeline or item execution stage. @returns Localized stage label. */
export function scheduledPipelineStageText(t: WorkbenchText, stage: ScheduledPipelineItem['stage'] | 'pulling' | 'processing' | 'stopped' | 'paused'): string {
  switch (stage) {
    case 'pulling': return t('scheduledPipelineStagePulling')
    case 'processing': return t('scheduledPipelineStageProcessing')
    case 'queued': return t('scheduledPipelineStageQueued')
    case 'importing': return t('scheduledPipelineStageImporting')
    case 'analyzing': return t('scheduledPipelineStageAnalyzing')
    case 'searching': return t('scheduledPipelineStageSearching')
    case 'cropping': return t('scheduledPipelineStageCropping')
    case 'awaiting-upload': return t('scheduledPipelineAwaitingUpload')
    case 'completed': return t('scheduledPipelineStageCompleted')
    case 'failed': return t('scheduledPipelineStageFailed')
    case 'skipped': return t('scheduledPipelineStageSkipped')
    case 'stopped': return t('scheduledPipelineStageStopped')
    case 'paused': return t('scheduledPipelineStagePaused')
  }
}

/** @param error Persisted SafeFailure JSON payload. @param t Optional localized diagnostic presentation. @returns Safe explanation with the owning stage and code when localized presentation is requested. */
export function scheduledPipelineErrorMessage(error: unknown, t?: WorkbenchText): string | null {
  if (!error || typeof error !== 'object' || Array.isArray(error)) return null
  const record = error as Record<string, unknown>
  if (t && record.code === 'reference-unavailable' && record.stage === 'media') return `${t('scheduledPipelineMissingReference')} (media · reference-unavailable)`
  if (t && typeof record.safeMessage === 'string' && typeof record.stage === 'string' && typeof record.code === 'string') return `${record.safeMessage} (${record.stage} · ${record.code})${typeof record.suggestedAction === 'string' ? ` ${record.suggestedAction}` : ''}`
  if (typeof record.safeMessage === 'string' && record.safeMessage.trim()) return record.safeMessage
  if (typeof record.code === 'string' && record.code.trim()) return record.code
  return null
}

/** @param t Localized workbench text getter. @param current Latest persisted pipeline view. @returns Concise stage-accurate progress text without misleading 0/0 counts. */
export function formatScheduledPipelineSummary(t: WorkbenchText, current: ScheduledPipelineView): string {
  const total = current.items.length
  const done = current.items.filter(item => item.stage === 'completed').length
  const failed = current.items.filter(item => item.stage === 'failed').length
  if (current.stage === 'pulling') return t('scheduledPipelineSummaryPulling')
  if (current.status === 'running') {
    const runningItems = current.items.filter(item => item.stage === 'importing' || item.stage === 'analyzing' || item.stage === 'searching' || item.stage === 'cropping')
    if (runningItems.length > 1) {
      return t('scheduledPipelineSummaryParallel')
        .replace('{active}', String(runningItems.length))
        .replace('{done}', String(done))
        .replace('{total}', String(total))
        .replace('{stage}', scheduledPipelineStageText(t, runningItems[0]!.stage))
    }
    const activeIndex = current.items.findIndex(item => item.stage !== 'completed' && item.stage !== 'failed' && item.stage !== 'skipped')
    if (activeIndex >= 0) {
      const active = current.items[activeIndex]!
      return t('scheduledPipelineSummaryActive')
        .replace('{index}', String(activeIndex + 1))
        .replace('{total}', String(total))
        .replace('{stage}', scheduledPipelineStageText(t, active.stage))
    }
    return `${scheduledPipelineStageText(t, current.stage)} ${done}/${total}`
  }
  if (current.status === 'awaiting-upload') return t('scheduledPipelineAwaitingUpload')
  if (current.status === 'failed') {
    const passed = current.items.reduce((sum, item) => sum + item.cropPassedCount, 0), cropTotal = current.items.reduce((sum, item) => sum + item.cropTotalCount, 0)
    if (passed > 0) return t('scheduledPipelinePartial').replace('{passed}', String(passed)).replace('{total}', String(cropTotal))
    if (total === 0) return scheduledPipelineStageText(t, 'failed')
    return t('scheduledPipelineSummaryFailed').replace('{failed}', String(Math.max(failed, 1))).replace('{total}', String(total))
  }
  if (current.status === 'paused') {
    return total > 0
      ? t('scheduledPipelineSummaryPaused').replace('{done}', String(done)).replace('{total}', String(total))
      : scheduledPipelineStageText(t, 'paused')
  }
  if (current.status === 'stopped') {
    return total > 0
      ? t('scheduledPipelineSummaryStopped').replace('{done}', String(done)).replace('{total}', String(total))
      : scheduledPipelineStageText(t, 'stopped')
  }
  if (total === 0) {
    return current.skippedExisting > 0
      ? t('scheduledPipelineSummaryNoNew').replace('{skipped}', String(current.skippedExisting))
      : t('scheduledPipelineSummaryEmpty')
  }
  return t('scheduledPipelineSummaryCompleted').replace('{done}', String(done)).replace('{total}', String(total))
}

/** @param React Host React. @param ui Native primitives. @param Ratings Client-owned rating gallery. @returns Native task template action, structured editor and summary row. */
export function createScheduledPipelineUi(React: typeof import('react'), ui: typeof import('@deepseek-ai/dsh-client-ui-primitives'), Ratings: import('react').ComponentType<ScheduledRatingsProps>) {
  const SelectField = createSelectField(React, ui)
  const fallbackCache = createScheduledPipelineOptionsCache()
  function SelectRow(props: Parameters<typeof SelectField>[0]) {
    return (
      <label className="vc-sa-row vc-sa-select-row" title={props.options.find(option => option.value === props.value)?.label}>
        <span className="vc-sa-row-label">{props.label}</span>
        <SelectField {...props} />
      </label>
    )
  }
  const routeKey = (route: { provider: string; model: string }) => JSON.stringify([route.provider, route.model])

  function FormSkeleton({ label }: { label: string }) {
    return (
      <div className="vc-sa-skeleton" role="status" aria-busy="true" aria-label={label}>
        <section className="vc-sa-section">
          <span className="vc-skeleton-fill vc-sa-sk-heading" />
          <div className="vc-sa-card">
            <div className="vc-sa-row">
              <span className="vc-skeleton-fill vc-sa-sk-label" />
              <div className="vc-sa-grade-pills">
                <span className="vc-skeleton-fill vc-sa-sk-pill" />
                <span className="vc-skeleton-fill vc-sa-sk-pill" />
              </div>
            </div>
            <div className="vc-sa-metrics-row">
              <div className="vc-sa-metric-cell">
                <span className="vc-skeleton-fill vc-sa-sk-label-sm" />
                <span className="vc-skeleton-fill vc-sa-sk-input" />
              </div>
              <div className="vc-sa-metric-cell">
                <span className="vc-skeleton-fill vc-sa-sk-label-sm" />
                <span className="vc-skeleton-fill vc-sa-sk-input" />
              </div>
            </div>
          </div>
        </section>

        <section className="vc-sa-section">
          <span className="vc-skeleton-fill vc-sa-sk-heading" />
          <div className="vc-sa-card">
            <div className="vc-sa-row vc-sa-select-row">
              <span className="vc-skeleton-fill vc-sa-sk-label-sm" />
              <span className="vc-skeleton-fill vc-sa-sk-value" />
            </div>
            <div className="vc-sa-row vc-sa-select-row">
              <span className="vc-skeleton-fill vc-sa-sk-label" />
              <span className="vc-skeleton-fill vc-sa-sk-value vc-sa-sk-value-mid" />
            </div>
            <div className="vc-sa-row vc-sa-select-row">
              <span className="vc-skeleton-fill vc-sa-sk-label" />
              <span className="vc-skeleton-fill vc-sa-sk-value vc-sa-sk-value-mid" />
            </div>
            <div className="vc-sa-row vc-sa-effort-row">
              <span className="vc-skeleton-fill vc-sa-sk-label" />
              <span className="vc-skeleton-fill vc-sa-sk-segment" />
            </div>
          </div>
        </section>

        <section className="vc-sa-section">
          <span className="vc-skeleton-fill vc-sa-sk-heading-sm" />
          <span className="vc-skeleton-fill vc-sa-sk-textarea" />
        </section>

        <section className="vc-sa-section">
          <span className="vc-skeleton-fill vc-sa-sk-heading" />
          <div className="vc-sa-card">
            <div className="vc-sa-toggle-row">
              <div className="vc-sa-toggle-copy">
                <span className="vc-skeleton-fill vc-sa-sk-toggle-title" />
                <span className="vc-skeleton-fill vc-sa-sk-toggle-desc" />
              </div>
              <span className="vc-skeleton-fill vc-sa-sk-switch" />
            </div>
            <div className="vc-sa-toggle-row">
              <div className="vc-sa-toggle-copy">
                <span className="vc-skeleton-fill vc-sa-sk-toggle-title-sm" />
                <span className="vc-skeleton-fill vc-sa-sk-toggle-desc" />
              </div>
              <span className="vc-skeleton-fill vc-sa-sk-switch" />
            </div>
            <div className="vc-sa-notice-row">
              <span className="vc-skeleton-fill vc-sa-sk-notice" />
            </div>
          </div>
        </section>
      </div>
    )
  }

  function Form({ initial, invoke, t, pipelineOptionsCache, onSave, onClose }: Pick<Injected, 'invoke' | 't' | 'pipelineOptionsCache'> & { initial?: ScheduledPipeline; onSave(value: ScheduledPipeline): void; onClose(): void }) {
    const cache = pipelineOptionsCache ?? fallbackCache
    const remembered = React.useMemo(() => (initial ? null : readRememberedScheduledPipeline()), [initial])
    const seed = initial ?? remembered
    const cachedAtMount = cache.getSnapshot()
    const [loaded, setLoaded] = React.useState<ScheduledPipelineLoadedOptions | null>(() => cachedAtMount)
    const [reloadAttempt, setReloadAttempt] = React.useState(0)
    const [gradeS, setGradeS] = React.useState(() => (seed ? seed.grades.includes('S') : true))
    const [gradeA, setGradeA] = React.useState(() => (seed ? seed.grades.includes('A') : true))
    const [selectedImageKeys, setSelectedImageKeys] = React.useState<string[]>(() => (initial?.selectedImageKeys ? [...initial.selectedImageKeys] : []))
    const [dedupePolicy, setDedupePolicy] = React.useState<'skip-processed' | 'allow-repeat'>(() => seed?.dedupePolicy ?? 'skip-processed')
    const [maxImages, setMaxImages] = React.useState(() => (seed ? String(initial?.selectedImageKeys?.length ?? seed.maxImagesPerRun) : '5'))
    const [targetPerImage, setTargetPerImage] = React.useState(() => (
      seed
        ? String(cachedAtMount ? Math.min(seed.targetCountPerImage, cachedAtMount.options.maxTargetCount) : seed.targetCountPerImage)
        : String(cachedAtMount ? Math.min(4, cachedAtMount.options.maxTargetCount) : 4)
    ))
    const [workspaceId, setWorkspace] = React.useState(() => {
      if (seed && (!cachedAtMount || cachedAtMount.options.workspaces.some(ws => ws.id === seed.workspaceId))) return seed.workspaceId
      return cachedAtMount?.options.workspaces[0]?.id ?? ''
    })
    const [coordinator, setCoordinator] = React.useState(() => {
      if (seed) {
        const key = routeKey(seed.conversationModel)
        if (!cachedAtMount || cachedAtMount.options.conversationModels.some(model => routeKey(model) === key)) return key
      }
      return cachedAtMount?.options.defaultConversationModel ? routeKey(cachedAtMount.options.defaultConversationModel) : ''
    })
    const [vision, setVision] = React.useState(() => {
      if (seed) {
        const key = routeKey(seed.visionModel)
        if (!cachedAtMount || cachedAtMount.options.visionModels.some(model => routeKey({ provider: model.provider, model: model.id }) === key)) return key
      }
      if (cachedAtMount?.snapshot.configuration.visionConfigured) return routeKey(cachedAtMount.snapshot.configuration.vision)
      const firstVision = cachedAtMount?.options.visionModels[0]
      return firstVision ? routeKey({ provider: firstVision.provider, model: firstVision.id }) : ''
    })
    const [effort, setEffort] = React.useState<'low' | 'medium' | 'high'>(() => seed?.reasoningEffort ?? 'high')
    const [brief, setBrief] = React.useState(() => seed?.taskBrief ?? t('scheduledPipelineDefaultBrief'))
    const [directCrop, setDirectCrop] = React.useState(() => (seed ? seed.directCrop : true))
    const [imageRoute, setImageRoute] = React.useState<Pick<ImageOptions['settings'], 'imageProvider' | 'imageSourceId' | 'imageModel'> | undefined>(() => {
      if (seed?.imageRoute) return seed.imageRoute
      const settings = cachedAtMount?.imageOptions.settings
      return settings ? { imageProvider: settings.imageProvider, imageSourceId: settings.imageSourceId, imageModel: settings.imageModel } : undefined
    })
    const [allowPartialDirectCrop, setAllowPartialDirectCrop] = React.useState(() => (seed ? seed.allowPartialDirectCrop : true))
    const [error, setError] = React.useState('')

    React.useEffect(() => {
      const controller = new AbortController()
      setError('')
      void cache.load(invoke, controller.signal, { force: reloadAttempt > 0 }).then((next) => {
        if (controller.signal.aborted) return
        setLoaded(next)
        setImageRoute(current => current ?? { imageProvider: next.imageOptions.settings.imageProvider, imageSourceId: next.imageOptions.settings.imageSourceId, imageModel: next.imageOptions.settings.imageModel })
        if (!initial) {
          setTargetPerImage(current => {
            const parsedNum = Number(current)
            if (Number.isSafeInteger(parsedNum) && parsedNum >= 1 && parsedNum <= next.options.maxTargetCount) return current
            return String(Math.min(seed?.targetCountPerImage ?? 4, next.options.maxTargetCount))
          })
          setWorkspace(current => (
            next.options.workspaces.some(ws => ws.id === current) ? current : (next.options.workspaces[0]?.id ?? '')
          ))
          setCoordinator(current => (
            next.options.conversationModels.some(model => routeKey(model) === current)
              ? current
              : (next.options.defaultConversationModel ? routeKey(next.options.defaultConversationModel) : (next.options.conversationModels[0] ? routeKey(next.options.conversationModels[0]) : ''))
          ))
          setVision(current => {
            if (next.options.visionModels.some(model => routeKey({ provider: model.provider, model: model.id }) === current)) return current
            if (next.snapshot.configuration.visionConfigured) {
              const configured = routeKey(next.snapshot.configuration.vision)
              if (next.options.visionModels.some(model => routeKey({ provider: model.provider, model: model.id }) === configured)) return configured
            }
            const first = next.options.visionModels[0]
            return first ? routeKey({ provider: first.provider, model: first.id }) : ''
          })
        }
      }).catch(() => { if (!controller.signal.aborted && !cache.getSnapshot()) setError(t('scheduledFailed')) })
      return () => controller.abort()
    }, [cache, invoke, initial, seed, reloadAttempt])

    const options = loaded?.options ?? null
    const imageOptions = loaded?.imageOptions ?? null
    const imageProvider = imageOptions?.providers.find(provider => provider.id === imageRoute?.imageProvider)
    const imageSource = imageProvider?.sources.find(source => source.id === imageRoute?.imageSourceId)
    const imageModels = imageRoute ? imageModelsForRoute(imageOptions, imageRoute) : []
    const imageReady = !!imageRoute?.imageSourceId && !!imageRoute.imageModel && imageRouteReady(imageOptions, imageRoute)
    const grades: ('S' | 'A')[] = [...(gradeS ? ['S' as const] : []), ...(gradeA ? ['A' as const] : [])]
    const selectedCoordinator = options?.conversationModels.find(model => routeKey(model) === coordinator)
    const selectedVision = options?.visionModels.find(model => routeKey({ provider: model.provider, model: model.id }) === vision)
    const maxImagesNum = selectedImageKeys.length > 0 ? selectedImageKeys.length : Number(maxImages), targetNum = Number(targetPerImage)
    const valid = Boolean(
      options && grades.length > 0 && selectedCoordinator && selectedVision
      && options.workspaces.some(workspace => workspace.id === workspaceId)
      && brief.trim()
      && (!directCrop || imageReady)
      && Number.isSafeInteger(maxImagesNum) && maxImagesNum >= 1 && maxImagesNum <= 50
      && Number.isSafeInteger(targetNum) && targetNum >= 1 && targetNum <= options.maxTargetCount,
    )

    return (
      <ui.Modal
        open
        title={t('scheduledPipeline')}
        description={t('scheduledPipelineChoose')}
        closeLabel={t('close')}
        onClose={onClose}
        className="vc-dialog vc-sa-pipeline-dialog"
        footer={
          <div className="vc-dataset-actions">
            <ui.Button variant="outline" onClick={onClose}>{t('cancel')}</ui.Button>
            <ui.Button
              variant="primary"
              disabled={!valid}
              onClick={() => {
                if (!selectedCoordinator || !selectedVision) return
                const value = scheduledPipelineSchema.parse({
                  version: 1,
                  grades,
                  ...(selectedImageKeys.length > 0 ? { selectedImageKeys } : {}),
                  dedupePolicy,
                  maxImagesPerRun: maxImagesNum,
                  targetCountPerImage: targetNum,
                  workspaceId,
                  taskBrief: brief.trim(),
                  conversationModel: {
                    provider: selectedCoordinator.provider,
                    model: selectedCoordinator.model,
                  },
                  visionModel: { provider: selectedVision.provider, model: selectedVision.id },
                  reasoningEffort: effort,
                  directCrop,
                  ...(directCrop && imageRoute ? { imageRoute } : {}),
                  allowPartialDirectCrop: directCrop ? allowPartialDirectCrop : false,
                  uploadPolicy: 'disabled',
                })
                const { selectedImageKeys: _pinned, ...rememberable } = value
                saveRememberedScheduledPipeline(rememberable)
                onSave(value)
              }}
            >
              {t(initial ? 'scheduledApply' : 'scheduledNext')}
            </ui.Button>
          </div>
        }
      >
        <div className="vc-sa-form">
          {error && <div className="vc-sa-alert-row" role="alert"><p className="vc-sa-alert">{error}</p><ui.Button size="sm" variant="outline" onClick={() => setReloadAttempt(value => value + 1)}>{t('retry')}</ui.Button></div>}
          {!options ? (
            error ? null : <FormSkeleton label={t('scheduledLoading')} />
          ) : (
            <>
              <section className="vc-sa-section">
                <h4 className="vc-sa-section-title">{t('scheduledPipelineSectionPull')}</h4>
                <div className="vc-sa-card">
                  <Ratings
                    invoke={invoke}
                    t={t}
                    selected={grades}
                    onToggle={grade => { if (grade === 'S') setGradeS(value => !value); if (grade === 'A') setGradeA(value => !value) }}
                    selectedKeys={selectedImageKeys}
                    onSelectKeys={(keys, impliedGrades) => {
                      setSelectedImageKeys(keys)
                      if (keys.length > 0) {
                        setMaxImages(String(keys.length))
                        if (impliedGrades.includes('S')) setGradeS(true)
                        if (impliedGrades.includes('A')) setGradeA(true)
                      }
                    }}
                  />
                  <div className="vc-sa-metrics-row">
                    <label className="vc-sa-metric-cell">
                      <span className="vc-sa-row-label">{t('scheduledPipelineMaxImagesShort')}</span>
                      <span className="vc-sa-number-group">
                        <ui.Input
                          type="number"
                          min={1}
                          max={50}
                          value={maxImages}
                          disabled={selectedImageKeys.length > 0}
                          className="vc-sa-number-input"
                          onChange={event => setMaxImages(event.target.value)}
                        />
                        <span className="vc-sa-unit">{t('scheduledPipelineUnitImages')}</span>
                      </span>
                    </label>
                    <label className="vc-sa-metric-cell">
                      <span className="vc-sa-row-label">{t('scheduledPipelineTargetPerImageShort')}</span>
                      <span className="vc-sa-number-group">
                        <ui.Input
                          type="number"
                          min={1}
                          max={options.maxTargetCount}
                          value={targetPerImage}
                          className="vc-sa-number-input"
                          onChange={event => setTargetPerImage(event.target.value)}
                        />
                        <span className="vc-sa-unit">{t('scheduledPipelineUnitImages')}</span>
                      </span>
                    </label>
                  </div>
                  <div className="vc-sa-row vc-sa-effort-row">
                    <span className="vc-sa-row-label">{t('scheduledPipelineDedupeLabel')}</span>
                    <ui.SegmentedControl
                      id="vc-sa-pipeline-dedupe"
                      className="vc-sa-effort-control"
                      label={t('scheduledPipelineDedupeLabel')}
                      value={selectedImageKeys.length > 0 ? 'allow-repeat' : dedupePolicy}
                      options={[
                        { value: 'skip-processed', label: t('scheduledPipelineDedupeSkip'), disabled: selectedImageKeys.length > 0 },
                        { value: 'allow-repeat', label: t('scheduledPipelineDedupeRepeat') },
                      ]}
                      onChange={value => {
                        if (selectedImageKeys.length === 0) setDedupePolicy(value)
                      }}
                    />
                  </div>
                  <div className="vc-sa-notice-row">
                    <span>{t(selectedImageKeys.length > 0 ? 'scheduledPipelineDedupePinnedHint' : dedupePolicy === 'allow-repeat' ? 'scheduledPipelineDedupeRepeatHint' : 'scheduledPipelineDedupeSkipHint')}</span>
                  </div>
                </div>
              </section>

              <section className="vc-sa-section">
                <h4 className="vc-sa-section-title">{t('scheduledPipelineSectionRuntime')}</h4>
                <div className="vc-sa-card">
                  <SelectRow
                    label={t('scheduledWorkspace')}
                    value={workspaceId}
                    options={options.workspaces.map(workspace => ({
                      value: workspace.id,
                      label: workspace.title ? `${workspace.title} · ${workspace.path}` : workspace.path,
                    }))}
                    onChange={setWorkspace}
                  />
                  <SelectRow
                    label={t('scheduledCoordinator')}
                    value={coordinator}
                    options={options.conversationModels.map(model => ({ value: routeKey(model), label: model.label }))}
                    onChange={setCoordinator}
                  />
                  <SelectRow
                    label={t('scheduledVision')}
                    value={vision}
                    options={options.visionModels.map(model => ({
                      value: routeKey({ provider: model.provider, model: model.id }),
                      label: `${model.providerName} / ${model.name}`,
                    }))}
                    onChange={setVision}
                  />
                  <div className="vc-sa-row vc-sa-effort-row">
                    <span className="vc-sa-row-label">{t('scheduledPipelineEffortShort')}</span>
                    <ui.SegmentedControl
                      id="vc-sa-pipeline-effort"
                      className="vc-sa-effort-control"
                      label={t('scheduledPipelineReasoningEffort')}
                      value={effort}
                      options={[
                        { value: 'low', label: t('scheduledPipelineEffortLow') },
                        { value: 'medium', label: t('scheduledPipelineEffortMedium') },
                        { value: 'high', label: t('scheduledPipelineEffortHigh') },
                      ]}
                      onChange={setEffort}
                    />
                  </div>
                </div>
              </section>

              <section className="vc-sa-section">
                <label className="vc-sa-brief-field">
                  <span className="vc-sa-section-title">{t('scheduledBrief')}</span>
                  <ui.TextArea
                    rows={3}
                    className="vc-sa-brief-textarea"
                    placeholder={t('scheduledBriefPlaceholder')}
                    value={brief}
                    onChange={event => setBrief(event.target.value)}
                  />
                </label>
              </section>

              <section className="vc-sa-section">
                <h4 className="vc-sa-section-title">{t('scheduledPipelineSectionHandoff')}</h4>
                <div className="vc-sa-card">
                  <div className="vc-sa-toggle-row">
                    <div className="vc-sa-toggle-copy">
                      <span className="vc-sa-toggle-title">{t('scheduledPipelineDirectCrop')}</span>
                      <span className="vc-sa-toggle-desc">{t('scheduledPipelineDirectCropHint')}</span>
                    </div>
                    <ui.Switch
                      checked={directCrop}
                      onChange={setDirectCrop}
                      label={t('scheduledPipelineDirectCrop')}
                    />
                  </div>
                  {directCrop && (
                    <div className="vc-sa-toggle-row">
                      <div className="vc-sa-toggle-copy">
                        <span className="vc-sa-toggle-title">{t('scheduledPipelineAllowPartialTitle')}</span>
                        <span className="vc-sa-toggle-desc">{t('scheduledPipelineAllowPartialCrop')}</span>
                      </div>
                      <ui.Switch
                        checked={allowPartialDirectCrop}
                        onChange={setAllowPartialDirectCrop}
                        label={t('scheduledPipelineAllowPartialCrop')}
                      />
                    </div>
                  )}
                  {directCrop && imageRoute && <>
                    <div className="vc-sa-image-route-row">
                      <label className="vc-sa-image-route-field">
                        <span className="vc-sa-row-label">{t('imageGenerationSource')}</span>
                        <SelectField label={t('imageGenerationSource')} value={imageRoute.imageProvider} options={[
                          { value: 'visual-curator-openai', label: t('scheduledPipelineImageApiKey') },
                          { value: 'autoflow-codex', label: t('scheduledPipelineImageCodex') },
                        ]} onChange={value => setImageRoute({ imageProvider: scheduledPipelineSchema.shape.imageRoute.unwrap().shape.imageProvider.parse(value), imageSourceId: '', imageModel: '' })} />
                      </label>
                      <label className="vc-sa-image-route-field">
                        <span className="vc-sa-row-label">{t(imageRoute.imageProvider === 'visual-curator-openai' ? 'imageGenerationApiKey' : 'imageGenerationCodexAccount')}</span>
                        <SelectField label={t(imageRoute.imageProvider === 'visual-curator-openai' ? 'imageGenerationApiKey' : 'imageGenerationCodexAccount')} value={imageRoute.imageSourceId} options={[
                          { value: '', label: t('imageGenerationAccount') },
                          ...(imageProvider?.sources ?? []).map(source => ({ value: source.id, label: `${source.name}${!source.available ? ` · ${t('unconfigured')}` : source.modelError ? ` · ${source.modelError}` : ''}` })),
                        ]} onChange={imageSourceId => {
                          const route = { imageProvider: imageRoute.imageProvider, imageSourceId }
                          setImageRoute({ ...route, imageModel: imageModelsForRoute(imageOptions, route)[0]?.id ?? '' })
                        }} />
                      </label>
                    </div>
                    <SelectRow label={t('wallpaperImageModel')} value={imageRoute.imageModel} options={imageModels.map(model => ({ value: model.id, label: model.name }))} disabled={imageModels.length === 0} onChange={imageModel => setImageRoute({ ...imageRoute, imageModel })} />
                    <div className="vc-sa-notice-row"><span>{t('scheduledPipelineImageRouteFrozen')}</span></div>
                    {!imageReady && <p className="vc-sa-alert" role="alert">{t('scheduledPipelineImageRouteUnavailable')}{imageSource?.modelError ? ` · ${imageSource.modelError}` : ''}</p>}
                  </>}
                  <div className="vc-sa-notice-row">
                    <span className="vc-sa-notice-dot" aria-hidden="true" />
                    <span>{t('scheduledPipelineUploadDisabled')}</span>
                  </div>
                </div>
              </section>
            </>
          )}
        </div>
      </ui.Modal>
    )
  }

  function Action({ onSelect, ...injected }: PropsRuntime<'schedule.task.templates.actions'> & Injected) {
    const [open, setOpen] = React.useState(false)
    return <>
      <ui.Button variant="outline" size="sm" onClick={() => setOpen(true)}><ui.IconClockOutlineRegular size={14} />{injected.t('scheduledPipeline')}</ui.Button>
      {open && <Form {...injected} onClose={() => setOpen(false)} onSave={value => {
        const label = value.selectedImageKeys?.length
          ? `${injected.t('scheduledPipelineSelectedTitle').replace('{count}', String(value.selectedImageKeys.length))} × ${value.targetCountPerImage}`
          : `${value.grades.join('/')} · ${value.maxImagesPerRun}×${value.targetCountPerImage}`
        onSelect({ title: `${injected.t('scheduledPipeline')} · ${label}`.slice(0, 120), prompt: scheduledPipelinePrompt(value) })
        setOpen(false)
      }} />}
    </>
  }

  function Editor({ value, onChange, disabled, task, ...injected }: PropsRuntime<'schedule.task.instructions.editor'> & Injected) {
    const [editing, setEditing] = React.useState(false)
    const [stopping, setStopping] = React.useState(false)
    const [pausing, setPausing] = React.useState(false)
    const [resuming, setResuming] = React.useState(false)
    const [retrying, setRetrying] = React.useState(false)
    const progress = injected.useScheduledPipelineProgress(state => state)
    const parsed = React.useMemo(() => { try { return readScheduledPipeline(value) } catch { return null } }, [value])
    const current = progress.value?.entries.find(entry => entry.scheduleId === task?.id)
    const effortLabel = (level: 'low' | 'medium' | 'high' | undefined) =>
      level === 'low' ? injected.t('scheduledPipelineEffortLow') : level === 'medium' ? injected.t('scheduledPipelineEffortMedium') : injected.t('scheduledPipelineEffortHigh')
    return <section className="vc-scheduled-search-summary" aria-label={injected.t('scheduledPipeline')}>
      {parsed ? <>
        <strong>{parsed.selectedImageKeys?.length
          ? `${injected.t('scheduledPipelineSelectedTitle').replace('{count}', String(parsed.selectedImageKeys.length))} × ${parsed.targetCountPerImage}`
          : `${parsed.grades.join(' / ')} · ${parsed.maxImagesPerRun} × ${parsed.targetCountPerImage}`}</strong>
        <p>{parsed.taskBrief}</p>
        <dl>
          <div><dt>{injected.t('scheduledCoordinator')}</dt><dd>{parsed.conversationModel.model}</dd></div>
          <div><dt>{injected.t('scheduledVision')}</dt><dd>{parsed.visionModel.model}</dd></div>
          <div><dt>{injected.t('scheduledPipelineEffortShort')}</dt><dd>{effortLabel(parsed.reasoningEffort)}</dd></div>
          <div><dt>{injected.t('scheduledPipelineDedupeLabel')}</dt><dd>{injected.t(parsed.dedupePolicy === 'allow-repeat' ? 'scheduledPipelineDedupeRepeat' : 'scheduledPipelineDedupeSkip')}</dd></div>
        </dl>
        <p className="vc-muted">{injected.t('scheduledPipelineUploadDisabled')}</p>
      </> : <p role="alert">{injected.t('scheduledPipelineInvalid')}</p>}
      {progress.failed && <div role="alert"><p>{injected.t('scheduledFailed')}</p><ui.Button size="sm" variant="outline" onClick={injected.refreshScheduledPipeline}>{injected.t('retry')}</ui.Button></div>}
      <div className="vc-dataset-actions">
        <ui.Button variant="outline" size="sm" disabled={disabled || !parsed} onClick={() => setEditing(true)}>{injected.t('scheduledPipelineEdit')}</ui.Button>
        <ui.Button variant="ghost" size="sm" disabled={disabled} onClick={() => onChange('')}>{injected.t('scheduledReset')}</ui.Button>
      </div>
      {task && <div className="vc-scheduled-search-progress">
        <strong>{injected.t('scheduledPipelineProgress')}</strong>
        {current ? <>
          <p>{formatScheduledPipelineSummary(injected.t, current)} · {injected.t('scheduledPipelineMatched').replace('{matched}', String(current.totalMatched)).replace('{skipped}', String(current.skippedExisting))}</p>
          {scheduledPipelineErrorMessage(current.error, injected.t) && <p className="vc-sa-alert" role="alert">{scheduledPipelineErrorMessage(current.error, injected.t)}</p>}
          <div className="vc-dataset-actions">
            {current.status === 'running' && <ui.Button variant="outline" size="sm" disabled={pausing || disabled} onClick={() => {
              setPausing(true)
              void injected.invoke('scheduled-pipeline-pause', { id: current.id }).then(injected.refreshScheduledPipeline).finally(() => setPausing(false))
            }}>{pausing ? injected.t('scheduledPipelinePausing') : injected.t('scheduledPipelinePause')}</ui.Button>}
            {current.status === 'paused' && <ui.Button variant="outline" size="sm" disabled={resuming || disabled} onClick={() => {
              setResuming(true)
              void injected.invoke('scheduled-pipeline-resume', { id: current.id }).then(injected.refreshScheduledPipeline).finally(() => setResuming(false))
            }}>{resuming ? injected.t('scheduledPipelineResuming') : injected.t('scheduledPipelineResume')}</ui.Button>}
            {(current.status === 'running' || current.status === 'paused') && <ui.Button variant="outline" size="sm" disabled={stopping || disabled} onClick={() => {
              setStopping(true)
              void injected.invoke('scheduled-pipeline-stop', { id: current.id }).then(injected.refreshScheduledPipeline).finally(() => setStopping(false))
            }}>{stopping ? injected.t('scheduledPipelineStopping') : injected.t('scheduledPipelineStop')}</ui.Button>}
            {(current.status === 'failed' || current.status === 'stopped' || current.status === 'awaiting-upload') && <ui.Button variant="outline" size="sm" disabled={retrying || disabled} onClick={() => {
              setRetrying(true)
              void injected.invoke('scheduled-pipeline-retry', { id: current.id }).then(injected.refreshScheduledPipeline).finally(() => setRetrying(false))
            }}>{injected.t('retry')}</ui.Button>}
          </div>
          {current.items.length > 0 && <ul className="vc-sa-progress-list">
            {current.items.map(item => {
              const itemError = scheduledPipelineErrorMessage(item.error, injected.t)
              const canPauseItem = ['queued', 'importing', 'analyzing', 'searching', 'cropping'].includes(item.stage)
              return <li key={item.key} className="vc-sa-progress-item">
                <div className="vc-sa-progress-item-info">
                  <span className="vc-sa-progress-item-title">
                    <span className="vc-sa-grade-badge" data-grade={item.grade}>{item.grade}</span>
                    <span>{item.name}</span>
                  </span>
                  <span className="vc-sa-progress-item-meta">
                    {scheduledPipelineStageText(injected.t, item.stage)} · {injected.t('scheduledPipelineItemCounts').replace('{qualified}', String(item.qualifiedCount)).replace('{target}', String(current.config.targetCountPerImage)).replace('{passed}', String(item.cropPassedCount)).replace('{total}', String(item.cropTotalCount))} · {injected.t('scheduledPipelineUploadNotConfigured')}
                  </span>
                  {itemError && <span className="vc-sa-progress-item-error" role="alert">{itemError}</span>}
                </div>
                <span className="vc-dataset-actions">
                  {canPauseItem && <ui.Button variant="outline" size="sm" disabled={pausing || disabled} onClick={() => {
                    setPausing(true)
                    void injected.invoke('scheduled-pipeline-pause', { id: current.id, itemKey: item.key }).then(injected.refreshScheduledPipeline).finally(() => setPausing(false))
                  }}>{injected.t('scheduledPipelineItemPause')}</ui.Button>}
                  {item.stage === 'paused' && <ui.Button variant="outline" size="sm" disabled={resuming || disabled} onClick={() => {
                    setResuming(true)
                    void injected.invoke('scheduled-pipeline-resume', { id: current.id, itemKey: item.key }).then(injected.refreshScheduledPipeline).finally(() => setResuming(false))
                  }}>{injected.t('scheduledPipelineItemResume')}</ui.Button>}
                  {item.stage === 'failed' && <ui.Button variant="outline" size="sm" disabled={retrying || disabled} onClick={() => {
                    setRetrying(true)
                    void injected.invoke('scheduled-pipeline-retry', { id: current.id, itemKey: item.key }).then(injected.refreshScheduledPipeline).finally(() => setRetrying(false))
                  }}>{injected.t('retry')}</ui.Button>}
                  {item.searchSessionId && <ui.Button variant="outline" size="sm" onClick={() => injected.openSession(item.searchSessionId!)}>{injected.t('scheduledOpen')}</ui.Button>}
                  {item.cropSessionId && <ui.Button variant="outline" size="sm" onClick={() => injected.openSession(item.cropSessionId!)}>{injected.t('scheduledOpenCrop')}</ui.Button>}
                </span>
              </li>
            })}
          </ul>}
        </> : <p>{injected.t('scheduledPipelinePending')}</p>}
      </div>}
      {editing && parsed && <Form {...injected} initial={parsed} onClose={() => setEditing(false)} onSave={config => { onChange(scheduledPipelinePrompt(config)); setEditing(false) }} />}
    </section>
  }

  function Summary({ task, ...injected }: PropsRuntime<'schedule.task.summary.content'> & Injected) {
    const progress = injected.useScheduledPipelineProgress(state => state)
    const parsed = React.useMemo(() => { try { return readScheduledPipeline(task.prompt) } catch { return null } }, [task.prompt])
    if (!parsed) return <span>{injected.t('scheduledPipelineInvalid')}</span>
    const current = progress.value?.entries.find(entry => entry.scheduleId === task.id)
    return <span className="vc-scheduled-row-summary">

      <span className="vc-scheduled-row-progress" data-status={current?.status ?? 'pending'}>
        {progress.failed && !current ? injected.t('scheduledProgressFailed') : current ? formatScheduledPipelineSummary(injected.t, current) : injected.t(task.status === 'active' ? 'scheduledPipelineAwaiting' : 'scheduledPipelineNotStarted')}
      </span>
      {current && <span className="vc-scheduled-row-catalog">{injected.t('scheduledPipelineMatched').replace('{matched}', String(current.totalMatched)).replace('{skipped}', String(current.skippedExisting))}</span>}
    </span>
  }

  function ContextActions({ task, disabled, onClose, ...injected }: PropsRuntime<'schedule.task.context-actions.content'> & Injected) {
    const progress = injected.useScheduledPipelineProgress(state => state)
    const current = progress.value?.entries.find(entry => entry.scheduleId === task.id)
    const failedCount = current?.items.filter(item => item.stage === 'failed').length ?? 0
    const [retrying, setRetrying] = React.useState(false), [failed, setFailed] = React.useState(false)
    return <>
      <ui.MenuItemButton icon={<ui.IconRefreshOutlineRegular size={14} />} disabled={disabled || retrying || !failedCount || current?.status === 'running'} onSelect={() => {
        if (!current || retrying) return
        setRetrying(true); setFailed(false)
        void injected.invoke('scheduled-pipeline-retry', { id: current.id, failedOnly: true }).then(() => { injected.refreshScheduledPipeline(); onClose() }, () => setFailed(true)).finally(() => setRetrying(false))
      }}>{injected.t('scheduledPipelineRetryFailed')}{failedCount > 0 ? ` · ${failedCount}` : ''}</ui.MenuItemButton>
      {failed && <div className="vc-sa-context-error" role="alert">{injected.t('scheduledPipelineRetryFailedError')}</div>}
    </>
  }

  return { Action, Editor, Summary, ContextActions }
}
