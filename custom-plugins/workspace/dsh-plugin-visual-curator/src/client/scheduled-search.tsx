/** @jsxRuntime classic */
/** @jsx React.createElement */
/** @jsxFrag React.Fragment */
/** Image-search templates reuse the native automation timing and task editor. */
import type { PropsRuntime, HostObservable, InjectFace } from '@deepseek-ai/dsh-client-ui-slots'
import type {} from '@deepseek-ai/dsh-client-ui-schedule/client'
import { z } from 'zod'
import { datasetListSchema, type DatasetEntry } from '../shared/datasets.ts'
import { searchConversationModelSchema } from '../shared/search-launch.ts'
import { visionModelsSchema } from '../shared/vision-models.ts'
import { isScheduledSearchPrompt, readScheduledSearch, scheduledSearchPrompt, scheduledSearchSchema, type ScheduledSearch } from '../shared/scheduled-search.ts'
import type { ClientTransport } from './store.ts'
import type { WorkbenchText } from './workbench-locale.ts'
import { createSelectField } from './select-field.tsx'
import type { ScheduledSearchProgressState } from './scheduled-search-progress.ts'

const optionsSchema = z.object({ workspaces: z.array(z.object({ id: z.string(), title: z.string(), path: z.string() })), conversationModels: z.array(searchConversationModelSchema.extend({ label: z.string() })), defaultConversationModel: searchConversationModelSchema.optional(), visionModels: visionModelsSchema.shape.models, defaultTargetCount: z.number().int().positive(), maxTargetCount: z.number().int().positive(), agentBatchExecution: z.literal(true), previewSearch: z.literal(true) })
const stylesSchema = z.object({ styles: z.array(z.object({ styleId: z.string(), name: z.string(), archived: z.boolean() })), configuration: z.object({ vision: z.object({ provider: z.string(), model: z.string() }), visionConfigured: z.boolean() }) })
type Injected = { invoke: ClientTransport['invoke']; t: WorkbenchText; openSession(id: string): void; refreshScheduledSearch(): void } & InjectFace<{ hooks: { scheduledSearchProgress: HostObservable<ScheduledSearchProgressState> } }>
/** @param input Candidate instruction editor. @returns Match token when this plugin owns the saved template, or null to pass through the chain. */
export function selectScheduledSearch(input: { value: string }): true | null { return isScheduledSearchPrompt(input.value) ? true : null }
/** @param input Catalog task. @returns Match token when its business summary belongs to this plugin, or null to pass through the chain. */
export function selectScheduledSearchSummary(input: Pick<PropsRuntime<'schedule.task.summary.content'>, 'task'>): true | null { return isScheduledSearchPrompt(input.task.prompt) ? true : null }
/** @param React Host React. @param ui Native primitives. @returns Native task template action and structured instruction editor. */
export function createScheduledSearchUi(React: typeof import('react'), ui: typeof import('@deepseek-ai/dsh-client-ui-primitives')) {
  const SelectField = createSelectField(React, ui)
  function Field(props: Parameters<typeof SelectField>[0]) { return <label title={props.options.find(option => option.value === props.value)?.label}><span>{props.label}</span><SelectField {...props} /></label> }
  const routeKey = (route: { provider: string; model: string }) => JSON.stringify([route.provider, route.model])
  function Form({ initial, invoke, t, onSave, onClose }: Pick<Injected, 'invoke' | 't'> & { initial?: ScheduledSearch; onSave(value: ScheduledSearch): void; onClose(): void }) {
    const [options, setOptions] = React.useState<z.infer<typeof optionsSchema> | null>(null), [styles, setStyles] = React.useState<z.infer<typeof stylesSchema>['styles']>([])
    const [styleId, setStyleId] = React.useState(initial?.styleId ?? ''), [datasetId, setDatasetId] = React.useState(initial?.search.datasetId ?? ''), [datasets, setDatasets] = React.useState<DatasetEntry[]>([]), [next, setNext] = React.useState<string | undefined>()
    const [workspaceId, setWorkspace] = React.useState(initial?.search.workspaceId ?? ''), [coordinator, setCoordinator] = React.useState(initial ? routeKey(initial.search.conversationModel) : ''), [vision, setVision] = React.useState(initial ? routeKey(initial.search.visionModel) : '')
    const [count, setCount] = React.useState(initial ? String(initial.search.targetCount) : ''), [brief, setBrief] = React.useState(initial?.search.taskBrief ?? ''), [loading, setLoading] = React.useState(false), [error, setError] = React.useState('')
    const [directCrop, setDirectCrop] = React.useState(initial ? initial.search.directCrop === true : true)
    const datasetRequest = React.useRef<AbortController>()
    React.useEffect(() => {
      const controller = new AbortController()
      void Promise.all([invoke('search-launch-options', { executionMode: 'agent-batch' }, controller.signal), invoke('snapshot', { includeStyleSamples: false, includeImages: false, includeRunSummaries: false }, controller.signal)]).then(([rawOptions, rawStyles]) => {
        const loaded = optionsSchema.parse(rawOptions), snapshot = stylesSchema.parse(rawStyles), collections = snapshot.styles.filter(style => !style.archived)
        setOptions(loaded); setStyles(collections)
        if (!initial) { setCount(String(loaded.defaultTargetCount)); setStyleId(collections[0]?.styleId ?? ''); setWorkspace(loaded.workspaces[0]?.id ?? ''); setCoordinator(loaded.defaultConversationModel ? routeKey(loaded.defaultConversationModel) : ''); if (snapshot.configuration.visionConfigured) setVision(routeKey(snapshot.configuration.vision)) }
      }).catch(() => { if (!controller.signal.aborted) setError(t('scheduledFailed')) })
      return () => controller.abort()
    }, [invoke])
    React.useEffect(() => {
      if (!styleId) return
      const controller = new AbortController(); datasetRequest.current = controller; setLoading(true); setDatasets([]); setNext(undefined)
      void invoke('datasets-list', { styleId, status: 'completed', reusableOnly: true }, controller.signal).then(raw => {
        const page = datasetListSchema.parse(raw); setDatasets(page.entries); setNext(page.nextPageToken)
      }).catch(() => { if (!controller.signal.aborted) setError(t('scheduledFailed')) }).finally(() => { if (!controller.signal.aborted) setLoading(false) })
      return () => { controller.abort(); if (datasetRequest.current === controller) datasetRequest.current = undefined }
    }, [invoke, styleId])
    const selectedDataset = datasets.find(dataset => dataset.exportId === datasetId), selectedCoordinator = options?.conversationModels.find(model => routeKey(model) === coordinator), selectedVision = options?.visionModels.find(model => routeKey({ provider: model.provider, model: model.id }) === vision)
    const valid = options && selectedDataset && selectedCoordinator && selectedVision && options.workspaces.some(workspace => workspace.id === workspaceId) && brief.trim() && Number.isSafeInteger(Number(count)) && Number(count) > 0 && Number(count) <= options.maxTargetCount
    return <ui.Modal open title={t('scheduledSearch')} description={t('scheduledChoose')} closeLabel={t('close')} onClose={onClose} className="vc-dialog vc-scheduled-search-dialog" footer={<div className="vc-dataset-actions"><ui.Button variant="outline" onClick={onClose}>{t('cancel')}</ui.Button><ui.Button variant="primary" disabled={!valid} onClick={() => {
      if (!selectedDataset || !selectedCoordinator || !selectedVision) return
      onSave(scheduledSearchSchema.parse({ version: 1, styleId, datasetName: `${selectedDataset.name} · v${selectedDataset.profileRevision}`, search: { workspaceId, modelProfileId: selectedDataset.modelProfileId, datasetId, taskBrief: brief.trim(), targetCount: Number(count), conversationModel: { provider: selectedCoordinator.provider, model: selectedCoordinator.model, ...(selectedCoordinator.reasoningEffort ? { reasoningEffort: selectedCoordinator.reasoningEffort } : {}) }, visionModel: { provider: selectedVision.provider, model: selectedVision.id }, includeNegativeDatasets: true, directCrop } }))
    }}>{t(initial ? 'scheduledApply' : 'scheduledNext')}</ui.Button></div>}>
      <div className="vc-scheduled-search-fields">
        {error && <p role="alert">{error}</p>}
        {!options ? <p role="status">{t('scheduledLoading')}</p> : <><div className="vc-scheduled-search-rows">
          <Field label={t('scheduledStyle')} value={styleId} options={styles.map(style => ({ value: style.styleId, label: style.name }))} onChange={value => { setStyleId(value); setDatasetId('') }} />
          <Field label={t('scheduledDataset')} value={datasetId} options={datasets.flatMap(dataset => dataset.exportId ? [{ value: dataset.exportId, label: `${dataset.name} · v${dataset.profileRevision} · ${t('scheduledReferences').replace('{count}', String(dataset.counts.references))}` }] : [])} onChange={setDatasetId} />
          {loading ? <p role="status">{t('scheduledLoading')}</p> : datasets.length === 0 && <p>{t('scheduledNoDataset')}</p>}
          {next && <ui.Button disabled={loading} onClick={() => {
            const controller = datasetRequest.current
            if (!controller) return
            setLoading(true)
            void invoke('datasets-list', { styleId, status: 'completed', reusableOnly: true, pageToken: next }, controller.signal).then(raw => {
              if (controller.signal.aborted) return
              const page = datasetListSchema.parse(raw); setDatasets(current => [...current, ...page.entries]); setNext(page.nextPageToken)
            }).catch(() => { if (!controller.signal.aborted) setError(t('scheduledFailed')) }).finally(() => { if (!controller.signal.aborted) setLoading(false) })
          }}>{t('scheduledMore')}</ui.Button>}
          <Field label={t('scheduledWorkspace')} value={workspaceId} options={options.workspaces.map(workspace => ({ value: workspace.id, label: workspace.title ? `${workspace.title} · ${workspace.path}` : workspace.path }))} onChange={setWorkspace} />
          <Field label={t('scheduledCoordinator')} value={coordinator} options={options.conversationModels.map(model => ({ value: routeKey(model), label: model.label }))} onChange={setCoordinator} />
          <Field label={t('scheduledVision')} value={vision} options={options.visionModels.map(model => ({ value: routeKey({ provider: model.provider, model: model.id }), label: `${model.providerName} / ${model.name}` }))} onChange={setVision} />
          <label>{t('scheduledCount')}<ui.Input type="number" min={1} max={options.maxTargetCount} value={count} onChange={event => setCount(event.target.value)} /></label>
          </div><label className="vc-scheduled-search-brief">{t('scheduledBrief')}<textarea rows={4} placeholder={t('scheduledBriefPlaceholder')} value={brief} onChange={event => setBrief(event.target.value)} /></label>
          <ui.Checkbox label={t('scheduledDirectCrop')} checked={directCrop} onChange={setDirectCrop} />
          <p className="vc-muted">{t('scheduledNoOverlap')}</p>
        </>}
      </div>
    </ui.Modal>
  }
  function Action({ onSelect, ...injected }: PropsRuntime<'schedule.task.templates.actions'> & Injected) {
    const [open, setOpen] = React.useState(false)
    return <><ui.Button variant="outline" size="sm" onClick={() => setOpen(true)}><ui.IconClockOutlineRegular size={14} />{injected.t('scheduledSearch')}</ui.Button>{open && <Form {...injected} onClose={() => setOpen(false)} onSave={value => { onSelect({ title: `${injected.t('scheduledSearch')} · ${value.datasetName}`.slice(0, 120), prompt: scheduledSearchPrompt(value) }); setOpen(false) }} />}</>
  }
  function Editor({ value, onChange, disabled, task, ...injected }: PropsRuntime<'schedule.task.instructions.editor'> & Injected) {
    const [editing, setEditing] = React.useState(false), [continuing, setContinuing] = React.useState(false), [continuationError, setContinuationError] = React.useState(false)
    const progress = injected.useScheduledSearchProgress(state => state)
    const parsed = React.useMemo(() => { try { return readScheduledSearch(value) } catch { return null } }, [value])
    const current = progress.value?.entries.find(entry => entry.launch.input.automation?.scheduleId === task?.id)
    const cropSessionId = current?.launch.wallpaper?.sessionId
    return <section className="vc-scheduled-search-summary" aria-label={injected.t('scheduledSearch')}>
      {parsed ? <><strong>{parsed.datasetName}</strong><p>{parsed.search.taskBrief}</p><dl><div><dt>{injected.t('scheduledCount')}</dt><dd>{parsed.search.targetCount}</dd></div><div><dt>{injected.t('scheduledCoordinator')}</dt><dd>{parsed.search.conversationModel.model}</dd></div><div><dt>{injected.t('scheduledVision')}</dt><dd>{parsed.search.visionModel.model}</dd></div></dl></> : <p role="alert">{injected.t('scheduledInvalid')}</p>}
      {progress.failed && <div role="alert"><p>{injected.t('scheduledFailed')}</p><ui.Button size="sm" variant="outline" onClick={injected.refreshScheduledSearch}>{injected.t('retry')}</ui.Button></div>}
      <div className="vc-dataset-actions"><ui.Button variant="outline" size="sm" disabled={disabled || !parsed} onClick={() => setEditing(true)}>{injected.t('scheduledEdit')}</ui.Button><ui.Button variant="ghost" size="sm" disabled={disabled} onClick={() => onChange('')}>{injected.t('scheduledReset')}</ui.Button></div>
      {task && <div className="vc-scheduled-search-progress"><strong>{injected.t('scheduledProgress')}</strong>{current ? <><p>{injected.t(current.run?.status ?? (current.launch.status === 'failed' ? 'failed' : 'running'))} · {current.launch.qualified} / {current.launch.input.targetCount}</p>{current.launch.downloadLimitReached && current.launch.qualified < current.launch.input.targetCount && <div><p>{injected.t('scheduledDownloadExhausted')}</p><ui.Button size="sm" variant="outline" disabled={continuing || disabled} onClick={() => { setContinuing(true); setContinuationError(false); void injected.invoke('search-launch-resume', { id: current.launch.id, extendDownloads: true }).then(injected.refreshScheduledSearch).catch(() => setContinuationError(true)).finally(() => setContinuing(false)) }}>{injected.t('scheduledContinueSearch')}</ui.Button>{continuationError && <p role="alert">{injected.t('scheduledContinueFailed')}</p>}</div>}{current.launch.input.directCrop && <p>{injected.t('scheduledCropProgress')} · {current.launch.wallpaper ? `${injected.t(current.launch.wallpaper.status)} ${current.launch.wallpaper.passed} / ${current.launch.input.targetCount}` : injected.t('scheduledCropPending')}</p>}{cropSessionId && <ui.Button variant="outline" size="sm" onClick={() => injected.openSession(cropSessionId)}>{injected.t('scheduledOpenCrop')}</ui.Button>}{current.launch.error && <p role="alert">{current.launch.error.safeMessage}</p>}<ui.Button variant="outline" size="sm" disabled={!current.launch.sessionReady} onClick={() => injected.openSession(current.launch.sessionId)}>{injected.t('scheduledOpen')}</ui.Button></> : <p>{injected.t('scheduledPending')}</p>}</div>}
      {editing && parsed && <Form {...injected} initial={parsed} onClose={() => setEditing(false)} onSave={config => { onChange(scheduledSearchPrompt(config)); setEditing(false) }} />}
    </section>
  }
  function Summary({ task, ...injected }: PropsRuntime<'schedule.task.summary.content'> & Injected) {
    const progress = injected.useScheduledSearchProgress(state => state)
    const parsed = React.useMemo(() => { try { return readScheduledSearch(task.prompt) } catch { return null } }, [task.prompt])
    if (!parsed) return <span>{injected.t('scheduledInvalid')}</span>
    const current = progress.value?.entries.find(entry => entry.launch.input.automation?.scheduleId === task.id)
    return <span className="vc-scheduled-row-summary"><span className="vc-scheduled-row-dataset" title={parsed.datasetName}>{parsed.datasetName}</span><span>{injected.t('scheduledTarget').replace('{count}', String(parsed.search.targetCount))}</span><span className="vc-scheduled-row-progress" data-status={current?.run?.status ?? 'pending'}>{progress.failed ? injected.t('scheduledProgressFailed') : current ? `${injected.t(current.run?.status ?? (current.launch.status === 'failed' ? 'failed' : 'running'))} ${current.launch.qualified}/${current.launch.input.targetCount}` : injected.t(task.status === 'active' ? 'scheduledAwaiting' : 'scheduledNotStarted')}</span>{parsed.search.directCrop && <span>{injected.t('scheduledCropProgress')} {current?.launch.wallpaper ? `${current.launch.wallpaper.passed}/${parsed.search.targetCount} · ${injected.t(current.launch.wallpaper.status)}` : injected.t('scheduledCropPending')}</span>}</span>
  }
  return { Action, Editor, Summary }
}
