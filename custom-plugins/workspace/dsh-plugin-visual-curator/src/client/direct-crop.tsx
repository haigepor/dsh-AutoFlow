/** @jsxRuntime classic */
/** @jsx React.createElement */
/** @jsxFrag React.Fragment */
/** A collection-free page owns direct batches, explicit original selection and exact image navigation. */
import * as z from 'zod'
import { CuratorError } from '../shared/errors.ts'
import type { WorkbenchProps } from './workbench.tsx'
import type { WorkbenchText } from './workbench-locale.ts'
import type { ConfigurationView, Json } from './contract.ts'
import { directCropBatchSchema, directCropProfileSchema, directCropStartSchema, directCropStopDeleteReceiptSchema, type DirectCropBatch, type DirectCropProfile, type DirectCropStart } from '../shared/direct-crop.ts'
import { cropTestOptionsSchema } from '../shared/crop-test.ts'
import { createServerQueue } from './server-queue.tsx'
import { createGalleryReferenceDialog } from './gallery-reference-dialog.tsx'
import { createDirectCropCanvas } from './direct-crop-canvas.tsx'
import { serverImportViewSchema, type ServerImportView } from '../shared/server-queue.ts'
import { defaultImageModel, imageModelsForRoute, imageOptionsSchema, imageRouteReady, type ImageOptions } from './image-sources.ts'
import { createSelectField } from './select-field.tsx'

/** Direct UI operations remain authenticated native actions, not a public server API. */
export type DirectCropInvoke = (operation: string, args: Record<string, Json>, signal?: AbortSignal) => Promise<unknown>
type DirectSelection = Exclude<DirectCropStart['source'], { kind: 'server' | 'search' }> | { kind: 'server'; snapshotId: string; photos: { id: string; title: string }[] }
type LocalOriginalPicker = 'file' | 'folders'
type RemovalRow = DirectCropBatch | (ServerImportView & { importOnly: true })
type Removal = { mode: 'single' | 'selected' | 'all'; rows: RemovalRow[]; removed: number; stopOperationId: string }
const routeSchema = z.object({ runId: z.string(), imageVersionId: z.string().optional() })
const listSchema = z.object({ batches: z.array(directCropBatchSchema), total: z.number().int().nonnegative(), nextOffset: z.number().int().nonnegative().optional(), imports: z.array(serverImportViewSchema).default([]) })
const pickedSchema = z.object({ files: z.array(z.object({ path: z.string().min(1), name: z.string().min(1), size: z.number().int().nonnegative().optional(), readable: z.boolean().optional() })), cancelled: z.boolean().optional() })
const reasoningEffortSchema = z.enum(['low', 'medium', 'high'])
type DirectReasoningEffort = z.infer<typeof reasoningEffortSchema>
type ImportSelection = { operationId: string; name: string; selection: DirectSelection; workspaceId?: string | undefined; cropProfile?: DirectCropProfile | undefined; reasoningEffort?: DirectReasoningEffort | undefined; imageRoute: ConfigurationView['wallpaperImage']; cropTest?: DirectCropStart['cropTest']; expansionTest?: true | undefined; expansionSession?: DirectCropStart['expansionSession']; preparationPreview?: DirectCropStart['preparationPreview']; allowPreparationGeneration?: boolean | undefined }
type PendingImport = ImportSelection & { details: Map<string, z.infer<typeof pickedSchema>['files'][number]>; count: number; createdAt: string; waiting?: boolean; runId?: string; error?: string }
const imagePreferencesSchema = z.object({ selected: directCropStartSchema.shape.imageRoute.unwrap(), providers: z.record(z.string(), directCropStartSchema.shape.imageRoute.unwrap()) })
const failureSchema = z.object({ code: z.string(), stage: z.string() })
const sizeLabel = (bytes: number) => new Intl.NumberFormat(undefined, { maximumFractionDigits: 1 }).format(bytes / 1_048_576) + ' MiB'
const cropModelKey = (model: { provider: string; model: string }) => JSON.stringify([model.provider, model.model])

function importArgs({ selection, name, workspaceId, cropProfile, reasoningEffort, imageRoute, cropTest, expansionTest, expansionSession, preparationPreview, allowPreparationGeneration }: Omit<ImportSelection, 'operationId'>): Record<string, Json> {
  const session = preparationPreview ?? cropTest ?? expansionSession
  const vision = session && { ...(session.workspaceId ? { workspaceId: session.workspaceId } : {}), ...(session.model ? { model: session.model } : {}) }
  const effort = reasoningEffort ? { reasoningEffort } : {}
  if (cropTest && vision) return { name, source: selection, cropTest: vision, ...effort }
  if (preparationPreview && vision) return { name, source: selection, preparationPreview: vision, ...effort, ...(allowPreparationGeneration ? { imageRoute } : {}) }
  const profile = selection.kind !== 'server' && !expansionTest && cropProfile === 'daily' ? { cropProfile: 'daily' as const } : {}
  return selection.kind === 'server'
    ? { name, snapshotId: selection.snapshotId, ids: selection.photos.map(photo => photo.id), imageRoute, ...effort, ...(workspaceId ? { workspaceId } : {}) }
    : { name, source: selection, imageRoute, ...profile, ...effort, ...(workspaceId ? { workspaceId } : {}), ...(expansionTest ? { expansionTest, ...(vision ? { expansionSession: vision } : {}) } : {}) }
}

function localImportParts(input: ImportSelection, limits: ConfigurationView['limits']): ImportSelection[] | null {
  if (input.selection.kind !== 'local') return [input]
  const { files } = input.selection
  const encoder = new TextEncoder()
  const bytes = (value: unknown) => encoder.encode(JSON.stringify(value)).byteLength
  const requestBytes = (part: ImportSelection) => bytes({ operation: 'direct-crop-start', args: { ...importArgs(part), operationId: part.operationId } })
  if (files.length <= limits.maxImportFiles && requestBytes(input) <= limits.maxClientRequestBytes) return [input]
  if (input.cropTest || input.expansionTest || input.preparationPreview) return null
  const suffix = ` (${files.length}/${files.length})`
  const name = input.name.slice(0, 160 - suffix.length).trimEnd()
  const envelopeBytes = requestBytes({ ...input, name: name + suffix, operationId: `${input.operationId}:${files.length}`, selection: { kind: 'local', files: [] } })
  const groups: typeof files[] = []
  let part: typeof files = [], partBytes = envelopeBytes
  for (const file of files) {
    const fileBytes = bytes(file)
    if (envelopeBytes + fileBytes > limits.maxClientRequestBytes) return null
    if (part.length === limits.maxImportFiles || partBytes + fileBytes + (part.length ? 1 : 0) > limits.maxClientRequestBytes) {
      groups.push(part)
      part = []; partBytes = envelopeBytes
    }
    partBytes += fileBytes + (part.length ? 1 : 0)
    part.push(file)
  }
  if (part.length) groups.push(part)
  return groups.map((files, index) => ({
    ...input, name: `${name} (${index + 1}/${groups.length})`, operationId: `${input.operationId}:${index + 1}`,
    selection: { kind: 'local', files },
  }))
}

function directCropFailure(t: WorkbenchText, failure: unknown, fallback: 'directCropPickError' | 'directCropStartError' | 'directCropExportError' | 'directCropReadError' | 'directCropDeleteError' | 'directCropDeletePrepareError' | 'previewQualityReviewStartError'): string {
  const parsed = failureSchema.safeParse(failure)
  if (!parsed.success) return t(fallback)
  const { code, stage } = parsed.data
  if (stage === 'storage-migration' && code === 'constraint-conflict') return t('imageStorageMovingBusy')
  if (fallback === 'directCropDeletePrepareError') return t(stage === 'direct-crop-delete-preview' && code === 'constraint-conflict' ? 'directCropListChanged' : fallback)
  if (fallback === 'directCropDeleteError') return t(stage === 'direct-crop-delete-stop' ? 'directCropDeleteStopFailed' : code === 'constraint-conflict' ? 'directCropDeleteStopFirst' : fallback)
  if (code === 'invalid-input' && stage === 'media') return t('directCropInvalidImage')
  if (code === 'configuration-required' && (stage === 'wallpaper-batch-workspace' || stage === 'crop-test-workspace')) return t('directCropWorkspaceRequired')
  if (code === 'configuration-required') return t('directCropModelRequired')
  if (code === 'capability-unavailable') return t('directCropPickerUnavailable')
  if (code === 'reference-unavailable' || code === 'owner-denied') return t('directCropUnreadable')
  if (code === 'budget-exhausted') return t(stage === 'media' ? 'directCropStorageLimitError' : 'directCropBudgetError')
  if (code === 'cancelled') return t('directCropCancelled')
  return t(fallback)
}
const settled = (batch: DirectCropBatch) => batch.removable
const running = (status: string) => ['created', 'running', 'pausing', 'cancelling'].includes(status)

/** @param React Shared Host runtime. @param ui Existing project primitives. @returns Direct workbench and source picker. */
export function createDirectCropPage(React: typeof import('react'), ui: typeof import('@deepseek-ai/dsh-client-ui-primitives/client')) {
  const ServerQueue = createServerQueue(React, ui), Canvas = createDirectCropCanvas(React, ui), GalleryPicker = createGalleryReferenceDialog(React, ui)
  const SelectField = createSelectField(React, ui)
  const { Button, Modal, Input, Tag, StateDot, Checkbox, Menu, SegmentedTabs } = ui
  return function DirectCropPage({ configuration, actions, t, refreshKey, visible, focusRun, onManageAccounts, renderFactorySlot }: { configuration: ConfigurationView; actions: WorkbenchProps['actions']; t: WorkbenchText; refreshKey: number; visible: boolean; focusRun?: { runId: string; token: number }; onManageAccounts(): void } & Pick<WorkbenchProps, 'renderFactorySlot'>) {
    const scope = configuration.ownerScopeId, key = `visual-curator:direct-route:${scope}`, invoke = actions.directCrop
    const focusRunId = focusRun?.runId, focusToken = focusRun?.token
    const appliedFocusToken = React.useRef<number | undefined>(undefined)
    const [route, setRoute] = React.useState<z.infer<typeof routeSchema>>(() => {
      try { return routeSchema.parse(JSON.parse(window.localStorage.getItem(key) ?? '{}')) }
      catch (error) { return { runId: '' } }
    })
    const [batches, setBatches] = React.useState<DirectCropBatch[]>([]), [nextOffset, setNextOffset] = React.useState<number | undefined>(), [loading, setLoading] = React.useState(true), [readError, setReadError] = React.useState(''), [error, setError] = React.useState('')
    const [imports, setImports] = React.useState<ServerImportView[]>([])
    const [admissions, setAdmissions] = React.useState<PendingImport[]>([])
    const awaitingImport = admissions.some(item => !item.error)
    const [localDetails, setLocalDetails] = React.useState(new Map<string, z.infer<typeof pickedSchema>['files'][number]>())
    const activePick = React.useRef<AbortController | null>(null)
    const retryAction = React.useRef<LocalOriginalPicker | 'export' | 'more' | null>(null)
    const [selection, setSelection] = React.useState<DirectSelection | null>(null), [importMenuOpen, setImportMenuOpen] = React.useState(false), [serverOpen, setServerOpen] = React.useState(false), [galleryOpen, setGalleryOpen] = React.useState(false), [name, setName] = React.useState(''), [pending, setPending] = React.useState<string | null>(null)
    const [cropTest, setCropTest] = React.useState<DirectCropStart['cropTest']>()
    const [selectedWorkspace, setSelectedWorkspace] = React.useState<string>()
    const cropProfileKey = `visual-curator:direct-crop-profile:${scope}`
    const [cropProfile, setCropProfile] = React.useState<DirectCropProfile>(() => {
      try { return directCropProfileSchema.parse(window.localStorage.getItem(cropProfileKey)) }
      catch (error) { return 'oppo' }
    })
    React.useEffect(() => {
      try { window.localStorage.setItem(cropProfileKey, cropProfile) }
      catch (error) { /* Current choice remains available when browser preference storage is unavailable. */ }
    }, [cropProfileKey, cropProfile])
    const reasoningEffortKey = `visual-curator:direct-reasoning-effort:${scope}`
    const [reasoningEffort, setReasoningEffort] = React.useState<DirectReasoningEffort>(() => {
      try { return reasoningEffortSchema.parse(window.localStorage.getItem(reasoningEffortKey)) }
      catch (error) { return 'high' }
    })
    const [dailyReasoningEffort, setDailyReasoningEffort] = React.useState<DirectReasoningEffort>('low')
    React.useEffect(() => {
      try { window.localStorage.setItem(reasoningEffortKey, reasoningEffort) }
      catch (error) { /* Current choice remains available when browser preference storage is unavailable. */ }
    }, [reasoningEffortKey, reasoningEffort])
    const [expansionTest, setExpansionTest] = React.useState<true>()
    const [preparationPreview, setPreparationPreview] = React.useState(false)
    const [allowPreparationGeneration, setAllowPreparationGeneration] = React.useState(false)
    const [expansionRoute, setExpansionRoute] = React.useState<ConfigurationView['wallpaperImage']>()
    const [cropTestOptions, setCropTestOptions] = React.useState<z.infer<typeof cropTestOptionsSchema>>()
    const [cropTestOptionsError, setCropTestOptionsError] = React.useState(false), [cropTestOptionsRevision, retryCropTestOptions] = React.useState(0)
    const choosingPreparation = !!selection && preparationPreview
    const choosingCropTest = !!selection && !!cropTest && !expansionTest && !choosingPreparation
    const choosingExpansionTest = !!selection && expansionTest === true
    const choosingVisionSession = choosingCropTest || choosingExpansionTest || choosingPreparation
    const effectiveCropProfile: DirectCropProfile = selection?.kind === 'server' || choosingVisionSession ? 'oppo' : cropProfile
    const effectiveReasoningEffort: DirectReasoningEffort = effectiveCropProfile === 'daily' ? dailyReasoningEffort : reasoningEffort
    const cropTestWorkspace = selectedWorkspace ?? cropTest?.workspaceId ?? cropTestOptions?.defaultWorkspaceId
    const cropTestModel = cropTest?.model ?? cropTestOptions?.defaultModel
    const cropTestCanStart = !!cropTestOptions?.workspaces.some(workspace => workspace.id === cropTestWorkspace) && !!cropTestOptions.models.some(option => option.provider === cropTestModel?.provider && option.model === cropTestModel?.model)
    const busy = pending !== null
    const imagePreferencesKey = `visual-curator:direct-image-routes:${scope}`
    const [imagePreferences, setImagePreferences] = React.useState(() => {
      try { return imagePreferencesSchema.parse(JSON.parse(window.localStorage.getItem(imagePreferencesKey) ?? 'null')) }
      catch (error) { return { selected: configuration.wallpaperImage, providers: { [configuration.wallpaperImage.imageProvider]: configuration.wallpaperImage } } }
    })
    const codexRoute = imagePreferences.providers['autoflow-codex'] ?? { imageProvider: 'autoflow-codex', imageSourceId: '', imageModel: '' }
    const useCodexRoute = choosingExpansionTest || choosingPreparation
    const needsImageRoute = !choosingCropTest && (!choosingPreparation || allowPreparationGeneration)
    const imageRoute = useCodexRoute ? expansionRoute ?? codexRoute : imagePreferences.selected
    const setImageRoute = (selected: ConfigurationView['wallpaperImage']) => {
      if (useCodexRoute) setExpansionRoute(selected)
      else setImagePreferences(previous => ({ selected, providers: { ...previous.providers, [selected.imageProvider]: selected } }))
    }
    React.useEffect(() => {
      try { window.localStorage.setItem(imagePreferencesKey, JSON.stringify(imagePreferences)) }
      catch (error) { /* Current choices remain available when browser preference storage is unavailable. */ }
    }, [imagePreferencesKey, imagePreferences])
    const [imageCatalog, setImageCatalog] = React.useState<{ provider: string; revision: string; options: ImageOptions } | null>(null), [imageOptionsError, setImageOptionsError] = React.useState(false), [imageOptionsRevision, retryImageOptions] = React.useState(0)
    const imageOptions = imageCatalog?.provider === imageRoute.imageProvider && imageCatalog.revision === configuration.revision ? imageCatalog.options : null
    const canStartWithImageRoute = !needsImageRoute || imageRouteReady(imageOptions, imageRoute) && (!choosingPreparation || !!imageRoute.imageSourceId && !!imageRoute.imageModel)
    const [exported, setExported] = React.useState<{ directory: string; files: number; excluded: number } | null>(null), [revision, refresh] = React.useState(0)
    const alive = React.useRef(true), lifetime = React.useRef(new AbortController()), request = React.useRef<{ value: string; operationId: string } | null>(null)
    const [checkedIds, setCheckedIds] = React.useState(new Set<string>()), [batchTotal, setBatchTotal] = React.useState(0)
    const [deleteTarget, setDeleteTarget] = React.useState<Removal | null>(null), [deleteError, setDeleteError] = React.useState(''), [deleteNotice, setDeleteNotice] = React.useState('')
    const [preparingAll, setPreparingAll] = React.useState(false), [deleteProgress, setDeleteProgress] = React.useState({ done: 0, total: 0 })
    const [deleteFailures, setDeleteFailures] = React.useState<{ runId: string; name: string; message: string }[]>([])
    const deleteRequests = React.useRef(new Map<string, string>()), listVersion = React.useRef(0)
    const reviewRequests = React.useRef(new Map<string, string>())
    const loadedPages = React.useRef(new Set<number>())
    const selectedId = React.useRef(route.runId); selectedId.current = route.runId
    const batch = batches.find(item => item.runId === route.runId)
    const currentImport = imports.find(item => item.runId === route.runId)
    const admissionRows = admissions.filter(item => !item.runId || !imports.some(row => row.runId === item.runId) && !batches.some(row => row.runId === item.runId))
    React.useEffect(() => { setAdmissions(previous => { const next = previous.filter(item => !item.runId || !imports.some(row => row.runId === item.runId) && !batches.some(row => row.runId === item.runId)); return next.length === previous.length ? previous : next }) }, [batches, imports])
    React.useEffect(() => { if (currentImport) { setRoute({ runId: '' }) } }, [currentImport?.runId])
    React.useEffect(() => { try { window.localStorage.setItem(key, JSON.stringify(route)) } catch (failure) { /* Saved tasks remain available when view preferences cannot be stored. */ } }, [key, route])
    React.useEffect(() => {
      const controller = new AbortController(); lifetime.current = controller; alive.current = true
      return () => { alive.current = false; controller.abort() }
    }, [])
    React.useEffect(() => {
      setImageOptionsError(false)
      if (!needsImageRoute) return
      if (imageCatalog?.provider === imageRoute.imageProvider && imageCatalog.revision === configuration.revision) return
      const controller = new AbortController()
      void invoke('wallpaper-options', { provider: imageRoute.imageProvider }, controller.signal).then(value => { if (!controller.signal.aborted) setImageCatalog({ provider: imageRoute.imageProvider, revision: configuration.revision, options: imageOptionsSchema.parse(value) }) }).catch(() => { if (!controller.signal.aborted) setImageOptionsError(true) })
      return () => controller.abort()
    }, [needsImageRoute, imageRoute.imageProvider, configuration.revision, imageOptionsRevision, invoke, imageCatalog])
    React.useEffect(() => {
      if (!selection) return
      const controller = new AbortController()
      setCropTestOptions(undefined); setCropTestOptionsError(false)
      void invoke('crop-test-options', {}, controller.signal).then(value => {
        if (!controller.signal.aborted) setCropTestOptions(cropTestOptionsSchema.parse(value))
      }).catch(() => { if (!controller.signal.aborted) setCropTestOptionsError(true) })
      return () => controller.abort()
    }, [!!selection, configuration.revision, cropTestOptionsRevision, invoke])
    React.useEffect(() => {
      if (!visible) return
      const controller = new AbortController(); let timer: ReturnType<typeof setTimeout> | undefined, reading = false
      const read = async () => {
        if (reading || document.hidden || controller.signal.aborted) return
        reading = true
        const version = listVersion.current
        try {
          const reply = listSchema.parse(await invoke('direct-crop-list', {}, controller.signal))
          let rows = reply.batches
          const focusPending = focusRunId && focusToken !== undefined && focusToken !== appliedFocusToken.current
          const requestedId = focusPending ? focusRunId : selectedId.current
          if (requestedId && !rows.some(item => item.runId === requestedId)) {
            const selected = listSchema.parse(await invoke('direct-crop-list', { runId: requestedId }, controller.signal))
            rows = [...rows, ...selected.batches]
          }
          if (controller.signal.aborted || version !== listVersion.current) return
          setBatches(previous => { const merged = loadedPages.current.size ? [...rows, ...previous.filter(item => !rows.some(row => row.runId === item.runId))] : rows; return JSON.stringify(previous) === JSON.stringify(merged) ? previous : merged }); setNextOffset(previous => loadedPages.current.size ? previous : reply.nextOffset); setReadError(''); setLoading(false); setBatchTotal(reply.total)
          if (focusPending) {
            if (rows.some(item => item.runId === focusRunId) || reply.imports.some(item => item.runId === focusRunId)) {
              appliedFocusToken.current = focusToken
              setRoute(current => current.runId === focusRunId ? current : { runId: focusRunId })
              setExported(null)
              setError('')
            } else {
              setReadError(t('directCropReadError'))
            }
          }
          setImports(previous => JSON.stringify(previous) === JSON.stringify(reply.imports) ? previous : reply.imports)
          if (awaitingImport || reply.imports.some(item => item.status === 'importing') || rows.some(item => running(item.wallpaper?.status ?? item.status))) timer = setTimeout(() => { void read() }, configuration.limits.pollIntervalMs)
        } catch (failure) { if (!controller.signal.aborted) { setReadError(directCropFailure(t, failure, 'directCropReadError')); setLoading(false) } }
        finally { reading = false }
      }
      const visibilityChanged = () => { clearTimeout(timer); if (!document.hidden) void read() }
      document.addEventListener('visibilitychange', visibilityChanged); void read()
      return () => { controller.abort(); clearTimeout(timer); document.removeEventListener('visibilitychange', visibilityChanged) }
    }, [invoke, revision, refreshKey, visible, focusRunId, focusToken, configuration.limits.pollIntervalMs, t, awaitingImport])
    const choose = (source: DirectSelection, test?: DirectCropStart['cropTest'] | 'expansion' | 'preparation') => {
      request.current = null; retryAction.current = null; setLocalDetails(new Map()); setSelection(source)
      setSelectedWorkspace(undefined)
      setCropTest(test === 'expansion' || test === 'preparation' ? {} : test); setExpansionTest(test === 'expansion' ? true : undefined)
      setPreparationPreview(test === 'preparation'); setAllowPreparationGeneration(false)
      setName(`${t(test === 'preparation' ? 'preparationPreview' : test === 'expansion' ? 'expansionTest' : test ? 'cropTest' : source.kind === 'server' ? 'serverNameDefault' : 'directCropDefaultName')} ${new Date().toLocaleString()}`)
      setGalleryOpen(false); setServerOpen(false); setError('')
    }
    const local = async (kind: LocalOriginalPicker) => {
      if (busy || activePick.current) return
      const controller = new AbortController()
      activePick.current = controller
      const signal = AbortSignal.any([lifetime.current.signal, controller.signal])
      setPending('pick'); setError(''); retryAction.current = kind
      try {
        const picked = pickedSchema.parse(await actions.pickLocalReferences(kind, signal, t(kind === 'file' ? 'directCropChoosePhotos' : 'directCropChooseLocalFolders')))
        if (signal.aborted || picked.cancelled) return
        if (!picked.files.length) {
          if (kind === 'folders') setError(t('directCropNoFolderImages'))
          return
        }
        const previous = selection?.kind === 'local' ? selection : null
        const originals = new Map(previous?.files.map(file => [file.path, file]))
        const details = new Map(previous ? localDetails : [])
        for (const file of picked.files) {
          if (originals.has(file.path)) continue
          originals.set(file.path, { path: file.path, name: file.name })
          details.set(file.path, file)
        }
        const next: DirectSelection = { kind: 'local', files: [...originals.values()] }
        if (previous) setSelection(next)
        else choose(next)
        setLocalDetails(details)
      } catch (failure) {
        if (!signal.aborted) setError(directCropFailure(t, failure, 'directCropPickError'))
      } finally {
        activePick.current = null
        if (alive.current) setPending(null)
      }
    }
    const start = async (saved?: PendingImport) => {
      const source = saved ? saved.selection : selection
      if (!source || busy || !saved && (!name.trim() || !files.length || files.some(file => !!file.issue) || choosingVisionSession && !cropTestCanStart)) return
      const batchName = saved ? saved.name : name.trim(), route = saved ? saved.imageRoute : imageRoute
      const vision = cropTestWorkspace && cropTestModel ? { workspaceId: cropTestWorkspace, model: cropTestModel } : undefined
      const test = saved ? saved.cropTest : choosingCropTest ? vision : undefined
      const draft = {
        name: batchName, selection: source, imageRoute: route, cropTest: test,
        workspaceId: saved ? saved.workspaceId : cropTestWorkspace,
        cropProfile: saved ? saved.cropProfile : effectiveCropProfile,
        reasoningEffort: saved ? saved.reasoningEffort : effectiveReasoningEffort,
        expansionTest: saved ? saved.expansionTest : expansionTest,
        expansionSession: saved ? saved.expansionSession : choosingExpansionTest ? vision : undefined,
        preparationPreview: saved ? saved.preparationPreview : choosingPreparation ? vision : undefined,
        allowPreparationGeneration: saved ? saved.allowPreparationGeneration : choosingPreparation && allowPreparationGeneration,
      }
      const value = JSON.stringify(importArgs(draft))
      const replacedId = saved ? saved.operationId : request.current?.operationId
      const operationId = saved ? saved.operationId : request.current?.value === value ? request.current.operationId : `direct-crop:${crypto.randomUUID()}`
      const parts = saved ? [{ ...draft, operationId }] : localImportParts({ ...draft, operationId }, configuration.limits)
      if (!parts) { setError(t(draft.preparationPreview ? 'preparationPreviewBatchLimit' : test ? 'cropTestBatchLimit' : draft.expansionTest ? 'expansionTestBatchLimit' : 'directCropImportPathTooLong')); return }
      request.current = { value, operationId }
      const createdAt = saved?.createdAt ?? new Date().toISOString()
      const queued: PendingImport[] = parts.map((part, index) => ({
        ...part, details: saved ? saved.details : localDetails,
        count: part.selection.kind === 'local' ? part.selection.files.length : part.selection.photos.length,
        createdAt, waiting: index > 0,
      }))
      const submitted = new Set(queued.map(item => item.operationId))
      setAdmissions(previous => [...previous.filter(item => item.operationId !== replacedId && !submitted.has(item.operationId)), ...queued])
      setSelection(null); setError(''); request.current = null
      for (const admission of queued) {
        if (admission.waiting && alive.current) setAdmissions(previous => previous.map(item => item.operationId === admission.operationId ? { ...item, waiting: false } : item))
        try {
          const accepted = z.object({ runId: z.string() }).parse(await invoke(source.kind === 'server' ? 'server-queue-start' : 'direct-crop-start',
            { ...importArgs(admission), operationId: admission.operationId },
            source.kind === 'local' ? undefined : lifetime.current.signal))
          if (alive.current) {
            if (queued.length > 1) setAdmissions(previous => previous.filter(item => item.operationId !== admission.operationId))
            else {
              setAdmissions(previous => previous.map(item => item.operationId === admission.operationId ? { ...item, runId: accepted.runId } : item))
            }
          }
        } catch (failure) {
          if (alive.current) setAdmissions(previous => previous.map(item => item.operationId === admission.operationId ? { ...item, waiting: false, error: directCropFailure(t, failure, 'directCropStartError') } : item))
        }
        if (alive.current) refresh(current => current + 1)
      }
    }
    const exportBatch = async () => {
      if (!batch?.wallpaper || batch.preparationPreview || batch.cropTest || batch.expansionTest || batch.previewQualityReview || busy) return
      setPending('export'); setError(''); retryAction.current = 'export'
      try {
        const reply = z.union([z.object({ cancelled: z.literal(true) }), z.object({ directory: z.string(), files: z.number(), excluded: z.number() })]).parse(await invoke('direct-crop-export', { runId: batch.wallpaper.runId, title: t('directCropExportTitle') }, lifetime.current.signal))
        if (alive.current && 'directory' in reply) setExported(reply)
      } catch (failure) { if (alive.current) setError(directCropFailure(t, failure, 'directCropExportError')) }
      finally { if (alive.current) setPending(null) }
    }
    const reviewPreviews = async (runId: string, complete?: true, imageVersionId?: string) => {
      if (!batch || busy) return
      const batchId = batch.runId
      const requestKey = `${runId}:${imageVersionId ?? 'all'}:${complete ? 'complete' : 'review'}`
      const operationId = reviewRequests.current.get(requestKey) ?? `wallpaper-preview-review:${crypto.randomUUID()}`
      reviewRequests.current.set(requestKey, operationId)
      retryAction.current = null
      setPending('preview-review')
      setError('')
      try {
        const review = z.object({ runId: z.string() }).parse(await invoke('wallpaper-preview-review', { operationId, sources: [{ runId, ...(imageVersionId ? { imageVersionId } : {}) }], ...(complete ? { complete: true, name: `${t('previewCompletionTitle')} · ${batch.name}`.slice(0, 160) } : {}) }, lifetime.current.signal))
        reviewRequests.current.delete(requestKey)
        if (alive.current) {
          if (selectedId.current === batchId) {
            setLoading(true)
            setRoute({ runId: review.runId })
          }
          refresh(current => current + 1)
        }
      } catch (failure) {
        if (alive.current && selectedId.current === batchId) setError(directCropFailure(t, failure, 'previewQualityReviewStartError'))
      } finally {
        if (alive.current) setPending(null)
      }
    }
    const retryImport = async (runId: string) => {
      if (busy) return
      setPending('retry-import'); setError('')
      try { await invoke('server-queue-import-retry', { runId }, lifetime.current.signal); if (alive.current) { setLoading(true); refresh(value => value + 1) } }
      catch (failure) { if (alive.current) setError(t('serverImportRetryFailed')) }
      finally { if (alive.current) setPending(null) }
    }
    const reloadBatches = () => { loadedPages.current.clear(); setNextOffset(undefined); refresh(current => current + 1) }
    const importRows = imports.map(item => ({...item,importOnly:true as const})), allRows:RemovalRow[]=[...batches,...importRows]
    const canRemove = (row: RemovalRow) => {
      if ('importOnly' in row) return (imports.find(item=>item.runId===row.runId)?.status ?? row.status)!=='importing'
      const current = batches.find(item => item.runId === row.runId)
      return settled(row) && (!current || settled(current))
    }
    const checkedRows = allRows.filter(row => checkedIds.has(row.runId)), selectable = allRows.filter(row=>!('importOnly' in row)||canRemove(row)), allChecked = selectable.length > 0 && selectable.every(row=>checkedIds.has(row.runId))
    React.useEffect(() => { setCheckedIds(current => { const next = new Set([...current].filter(id => allRows.some(row => row.runId === id))); return next.size === current.size ? current : next }) }, [batches, imports])
    const checkRow = (runId: string, checked: boolean) => setCheckedIds(current => { const next = new Set(current); if (checked) next.add(runId); else next.delete(runId); return next })
    const checkVisible = (checked: boolean) => setCheckedIds(current => { const next = new Set(current); for (const row of selectable) { if (checked) next.add(row.runId); else next.delete(row.runId) } return next })
    const openRemoval = (mode: Removal['mode'], rows: RemovalRow[]) => { setDeleteTarget({ mode, rows, removed: 0, stopOperationId: 'direct-crop-stop-delete:' + crypto.randomUUID() }); setDeleteError(''); setDeleteNotice(''); setDeleteFailures([]); setDeleteProgress({ done: 0, total: 0 }) }
    const closeDelete = () => { if (!busy) { setDeleteTarget(null); setDeleteError(''); setDeleteFailures([]) } }
    const prepareAll = async () => {
      if (busy) return
      setPending('delete-preview'); setPreparingAll(true); setDeleteError(''); setDeleteNotice('')
      const signal = AbortSignal.any([lifetime.current.signal, AbortSignal.timeout(configuration.limits.deadlineMs)])
      try {
        const read = async (offset: number) => listSchema.parse(await invoke('direct-crop-list', { offset }, signal))
        const first = await read(0), rows = [...first.batches], cursors = new Set([0])
        let offset = first.nextOffset
        while (offset !== undefined) {
          if (cursors.has(offset)) throw new CuratorError('constraint-conflict', 'direct-crop-delete-preview', 'The batch list changed during removal preparation.')
          cursors.add(offset)
          const page = await read(offset)
          if (page.total !== first.total || page.nextOffset !== undefined && page.nextOffset <= offset) throw new CuratorError('constraint-conflict', 'direct-crop-delete-preview', 'The batch list changed during removal preparation.')
          rows.push(...page.batches); offset = page.nextOffset
        }
        const unique = [...new Map(rows.map(row => [row.runId, row])).values()], latest = await read(0)
        if (unique.length !== first.total || latest.total !== first.total || latest.batches.map(row => row.runId).join(':') !== first.batches.map(row => row.runId).join(':')) throw new CuratorError('constraint-conflict', 'direct-crop-delete-preview', 'The batch list changed during removal preparation.')
        if (alive.current) { if (unique.length || first.imports.length) openRemoval('all', [...unique,...first.imports.map(item=>({...item,importOnly:true as const}))]); else { setDeleteError(t('directCropDeleteNone')); reloadBatches() } }
      } catch (failure) { if (alive.current) setDeleteError(directCropFailure(t, failure, 'directCropDeletePrepareError')) }
      finally { if (alive.current) { setPending(null); setPreparingAll(false) } }
    }
    const removableRows = deleteTarget?.rows.filter(canRemove) ?? [], retainedRows = deleteTarget?.rows.filter(row => !canRemove(row)) ?? []
    const stoppableRows = retainedRows.filter(row => !('importOnly' in row))
    const removeBatch = async (stopActive = false) => {
      const target = deleteTarget
      if (!target || busy) return
      const eligible = target.rows.filter(row => canRemove(row) || stopActive && !('importOnly' in row))
      if (!eligible.length) { setDeleteError(t('directCropDeleteStopFirst')); return }
      ++listVersion.current; setPending(stopActive ? 'stop-delete' : 'delete'); setDeleteError(''); setDeleteFailures([]); setDeleteProgress({ done: 0, total: eligible.length })
      const removed = new Set<string>(), blocked = new Set<string>(), failures: { runId: string; name: string; message: string }[] = []
      try {
        if (stopActive) {
          const scoped = eligible.filter((row): row is DirectCropBatch => !('importOnly' in row))
          const reply = directCropStopDeleteReceiptSchema.parse(await invoke('direct-crop-stop-delete', { runIds: scoped.map(row => row.runId), operationId: target.stopOperationId, stopActive: true }, lifetime.current.signal))
          const outcomes = reply.results.map(result => {
            const row = scoped.find(row => row.runId === result.runId)
            if (!row) throw new CuratorError('invalid-input', 'direct-crop-delete-receipt', 'The deletion receipt does not match the confirmed batches.')
            return { row, result }
          })
          if (outcomes.length !== scoped.length || new Set(outcomes.map(outcome => outcome.row.runId)).size !== scoped.length) throw new CuratorError('invalid-input', 'direct-crop-delete-receipt', 'The deletion receipt is missing a confirmed batch.')
          for (const { row, result } of outcomes) {
            if (result.deleted) removed.add(row.runId)
            else { blocked.add(row.runId); failures.push({ runId: row.runId, name: row.name, message: directCropFailure(t, result.error, 'directCropDeleteError') }) }
          }
          if (alive.current) setDeleteProgress({ done: outcomes.length, total: eligible.length })
        }
        for (const row of eligible.filter(row => !stopActive || 'importOnly' in row)) {
          lifetime.current.signal.throwIfAborted()
          let operationId = deleteRequests.current.get(row.runId)
          if (!operationId) { operationId = 'direct-crop-delete:' + crypto.randomUUID(); deleteRequests.current.set(row.runId, operationId) }
          try {
            z.strictObject({ runId: z.literal(row.runId), deleted: z.literal(true) }).parse(await invoke('importOnly' in row ? 'server-queue-import-delete' : 'direct-crop-delete', { runId: row.runId, operationId }, lifetime.current.signal))
            removed.add(row.runId)
          } catch (failure) {
            failures.push({ runId: row.runId, name: row.name, message: directCropFailure(t, failure, 'directCropDeleteError') })
            const parsed = failureSchema.safeParse(failure)
            if (parsed.success && parsed.data.code === 'constraint-conflict' && ['direct-crop-delete', 'direct-crop-delete-stop'].includes(parsed.data.stage)) blocked.add(row.runId)
            if (!stopActive && (!parsed.success || parsed.data.code !== 'constraint-conflict')) break
          } finally { if (alive.current) setDeleteProgress(current => ({ ...current, done: current.done + 1 })) }
        }
        if (!alive.current) return
        setImports(current=>current.filter(row=>!removed.has(row.runId))); setBatches(current => current.filter(row => !removed.has(row.runId)).map(row => blocked.has(row.runId) ? { ...row, removable: false } : row)); setCheckedIds(current => new Set([...current].filter(id => !removed.has(id)))); setRoute(current => removed.has(current.runId) ? { runId: '' } : current)
        const remaining = target.rows.filter(row => !removed.has(row.runId)).map(row => !('importOnly' in row) && blocked.has(row.runId) ? { ...row, removable: false } : row), totalRemoved = target.removed + removed.size
        setDeleteNotice(t('directCropDeleteSummary').replace('{removed}', String(totalRemoved)).replace('{remaining}', String(remaining.length)))
        if (failures.length) { setDeleteTarget({ ...target, rows: remaining, removed: totalRemoved }); setDeleteFailures(failures); setDeleteError(failures[0]!.message) }
        else setDeleteTarget(null)
      } catch (failure) { if (alive.current) setDeleteError(directCropFailure(t, failure, 'directCropDeleteError')) }
      finally { if (alive.current) { setPending(null); reloadBatches() } }
    }
    const more = async () => {
      if (nextOffset === undefined || busy) return
      setPending('more'); setError(''); retryAction.current = 'more'
      const version = listVersion.current
      try { const reply = listSchema.parse(await invoke('direct-crop-list', { offset: nextOffset }, lifetime.current.signal)); if (alive.current && version === listVersion.current) { setBatchTotal(reply.total); loadedPages.current.add(nextOffset); setBatches(previous => [...previous, ...reply.batches.filter(row => !previous.some(old => old.runId === row.runId))]); setNextOffset(reply.nextOffset) } }
      catch (failure) { if (alive.current) setError(directCropFailure(t, failure, 'directCropReadError')) }
      finally { if (alive.current) setPending(null) }
    }
    const onImage = React.useCallback((id: string) => setRoute(current => current.imageVersionId === id ? current : { ...current, imageVersionId: id }), [])
    const observedTask = React.useRef('')
    const onTask = React.useCallback((id: string) => { if (observedTask.current !== id) { observedTask.current = id; refresh(current => current + 1) } }, [])
    const files = selection?.kind === 'local' ? selection.files.map(file => {
      const details = localDetails.get(file.path)
      const issue = details?.readable === false ? t('directCropUnreadable') : details?.size === 0 ? t('directCropEmptyFile') : details?.size !== undefined && details.size > configuration.limits.maxImportBytes ? t('directCropTooLarge').replace('{limit}', sizeLabel(configuration.limits.maxImportBytes)) : ''
      return { id: file.path, name: file.name, size: details?.size, issue }
    }) : selection?.photos.map(photo => ({ id: photo.id, name: photo.title || photo.id, size: undefined, issue: '' })) ?? []
    const closeImport = () => { activePick.current?.abort(); setSelection(null); setCropTest(undefined); setExpansionTest(undefined); setPreparationPreview(false); setAllowPreparationGeneration(false); setError(''); retryAction.current = null }
    const editImport = (item: PendingImport) => {
      request.current = { value: JSON.stringify(importArgs(item)), operationId: item.operationId }; setSelection(item.selection); setName(item.name); setCropTest(item.preparationPreview ?? item.cropTest ?? item.expansionSession); setExpansionTest(item.expansionTest)
      setSelectedWorkspace(item.workspaceId)
      if (item.cropProfile) setCropProfile(item.cropProfile)
      if (item.reasoningEffort) {
        if (item.cropProfile === 'daily') setDailyReasoningEffort(item.reasoningEffort)
        else setReasoningEffort(item.reasoningEffort)
      }
      setPreparationPreview(item.preparationPreview !== undefined); setAllowPreparationGeneration(item.allowPreparationGeneration === true)
      if (item.expansionTest || item.preparationPreview) setExpansionRoute(item.imageRoute)
      else if (!item.cropTest) setImagePreferences(previous => ({ selected: item.imageRoute, providers: { ...previous.providers, [item.imageRoute.imageProvider]: item.imageRoute } }))
      setLocalDetails(item.details); setError('')
    }
    const pageId = React.useId()
    return <section className="vc-direct-page" data-vc-direct-crop aria-label={t('directCrop')}>
      <header className="vc-direct-pagebar" data-batch-open={!!batch || undefined}><div><>{batch && <Button size="sm" variant="ghost" onClick={() => setRoute({ runId: '' })}><ui.IconChevronLeftOutlineRegular size={16} />{t('directCropBatches')}</Button>}<h2 className="vc-direct-page-title">{batch?.name ?? t('directCropBatches')}</h2>{batch && <Tag tone={batch.cropProfile === 'daily' ? 'info' : 'neutral'}>{t(batch?.previewCompletion ? 'previewCompletionTitle' : batch?.preparationPreview ? 'preparationPreview' : batch?.previewQualityReview ? 'previewQualityReview' : batch?.cropTest ? 'cropTest' : batch?.expansionTest ? 'expansionTest' : batch?.cropProfile === 'daily' ? 'directCropProfileDailyTemplate' : 'directCropProfileOppoTemplate')}</Tag>}</></div><div>
        {batch ? !batch.preparationPreview && !batch.cropTest && !batch.expansionTest && !batch.previewQualityReview && <Button size="sm" variant="outline" disabled={busy || !batch.wallpaper?.passed} onClick={() => { void exportBatch() }}>{t('directCropExport')}</Button> : <>
          <Button hidden variant="outline" disabled={busy} onClick={() => choose({ kind: 'local', files: [] }, 'preparation')}>{t('preparationPreview')}</Button>
          <Button hidden variant="outline" disabled={busy} onClick={() => choose({ kind: 'local', files: [] }, {})}>{t('cropTest')}</Button>
          <Button hidden variant="outline" disabled={busy} onClick={() => choose({ kind: 'local', files: [] }, 'expansion')}>{t('expansionTest')}</Button>
          <Menu className="vc-import-picker vc-direct-main-action" listClassName="vc-menu" open={importMenuOpen} onClose={() => setImportMenuOpen(false)} portal autoFocus align="end"
            items={[
              { id: 'file', label: t('directCropLocal'), icon: <ui.IconPlusOutlineRegular size={16} />, disabled: busy },
              { id: 'folders', label: t('directCropLocalFolders'), icon: <ui.IconFolderOpenOutlineRegular size={16} />, disabled: busy },
              { id: 'gallery', label: t('directCropGallery'), icon: <ui.IconFolderOpenOutlineRegular size={16} />, disabled: busy },
              { id: 'server', label: t('serverQueue'), icon: <ui.IconBrowseOutlineRegular size={16} />, disabled: busy },
            ]}
            onSelect={value => {
              setImportMenuOpen(false)
              if (value === 'file' || value === 'folders') void local(value)
              else if (value === 'gallery') setGalleryOpen(true)
              else if (value === 'server') setServerOpen(true)
            }}
            anchor={<Button className="vc-direct-main-action" variant="primary" disabled={busy} aria-haspopup="menu" aria-expanded={importMenuOpen} onClick={() => setImportMenuOpen(value => !value)}><ui.IconPlusOutlineRegular size={16} />{t('directCropAddImages')}<ui.IconChevronDownOutlineRegular size={12} /></Button>}
          /></>}
        {batch?.origin === 'server' && <Button size="sm" variant="outline" onClick={() => setServerOpen(true)}>{t('serverQueue')}</Button>}
      </div></header>
      {readError && <div className="vc-notice" role="alert">{readError}<Button size="sm" onClick={() => refresh(value => value + 1)}>{t('retry')}</Button></div>}
      {error && !selection && <div className="vc-notice" role="alert">{error}{retryAction.current && <Button size="sm" disabled={busy} onClick={() => { const retry = retryAction.current; if (retry === 'file' || retry === 'folders') void local(retry); else if (retry === 'export') void exportBatch(); else if (retry === 'more') void more() }}>{t('retry')}</Button>}</div>}
      {exported && <div className="vc-direct-export-status" role="status"><span>{t('directCropExported').replace('{count}', String(exported.files))} · {t('directCropExcluded').replace('{count}', String(exported.excluded))}</span><code>{exported.directory}</code></div>}
      {!configuration.visionConfigured && !batch?.preparationPreview && !batch?.cropTest && !batch?.expansionTest && !batch?.previewQualityReview && !choosingVisionSession && <div className="vc-notice">{t('directCropModelRequired')}</div>}
      {batch ? <Canvas key={batch.runId} visible={visible} refreshKey={revision + refreshKey} onServer={() => setServerOpen(true)} batch={batch} invoke={invoke} scope={scope} pollMs={configuration.limits.pollIntervalMs} pageSize={configuration.limits.pageSize} t={t} imageVersionId={route.imageVersionId} onImage={onImage} onTask={onTask} reviewPreviews={reviewPreviews} actionPending={busy} reviewStarting={pending === 'preview-review'} liveConversation={actions.liveConversation} batchSidebar={actions.batchSidebar} renderFactorySlot={renderFactorySlot} /> : <div className="vc-direct-batches">
        <div className="vc-direct-table-toolbar"><div><Checkbox checked={allChecked} label={t('directCropSelectVisible')} disabled={busy || !selectable.length} onChange={checkVisible} /><span role="status">{t('directCropSelectionCount').replace('{selected}', String(checkedRows.length)).replace('{total}', String(batchTotal + imports.length + admissionRows.length))}</span>{checkedRows.length > 0 && <Button size="sm" variant="ghost" disabled={busy} onClick={() => setCheckedIds(new Set())}>{t('directCropClearSelection')}</Button>}</div><div><Button size="sm" variant="outline" disabled={busy || !checkedRows.length} onClick={() => openRemoval('selected', checkedRows)}><ui.IconTrashOutlineRegular size={14} />{t('directCropDeleteSelected')}</Button><Button size="sm" variant="ghost" className="vc-direct-delete-all" disabled={busy || !batchTotal && !imports.length} onClick={() => { void prepareAll() }}>{preparingAll && <StateDot state="ongoing" />}{t(preparingAll ? 'directCropDeletePreparing' : 'directCropDeleteAll')}</Button></div></div>
        {deleteNotice && !deleteTarget && <p className="vc-direct-delete-notice" role="status">{deleteNotice}</p>}
        {deleteError && !deleteTarget && <p className="vc-notice" role="alert">{deleteError}</p>}
        {loading && !batches.length && !imports.length && !admissionRows.length ? <div className="vc-workbench-skeleton-table" role="status" aria-label={t('workbenchLoading')}>
          {['dc-1', 'dc-2', 'dc-3', 'dc-4', 'dc-5'].map(id => <div key={id} className="vc-workbench-skeleton-row" aria-hidden="true">
            <span className="vc-skeleton-fill vc-workbench-sk-cell-wide" />
            <span className="vc-skeleton-fill vc-workbench-sk-cell-pill" />
            <span className="vc-skeleton-fill vc-workbench-sk-cell-sm" />
            <span className="vc-skeleton-fill vc-workbench-sk-cell-sm" />
          </div>)}
        </div> : batches.length || imports.length || admissionRows.length ? <>
          <div className="vc-direct-table-tray"><div className="vc-direct-table-scroll"><table className="vc-direct-batch-table"><colgroup><col className="vc-direct-col-check" /><col /><col className="vc-direct-col-source" /><col className="vc-direct-col-state" /><col className="vc-direct-col-count" /><col className="vc-direct-col-count" /><col className="vc-direct-col-time" /><col className="vc-direct-col-actions" /></colgroup><thead><tr><th scope="col">{t('directCropSelectColumn')}</th><th scope="col">{t('directCropName')}</th><th scope="col">{t('directCropSourceColumn')}</th><th scope="col">{t('directCropStatus')}</th><th scope="col">{t('directCropQuality')}</th><th scope="col">{t('directCropAttention')}</th><th scope="col">{t('directCropCreatedColumn')}</th><th scope="col">{t('directCropActionsColumn')}</th></tr></thead><tbody>{admissionRows.map(item => <React.Fragment key={item.operationId}><tr data-import-admission={item.operationId} data-admission-state={item.error ? 'failed' : item.waiting ? 'queued' : 'importing'}><td>—</td><td><strong className="vc-direct-import-name" title={item.name}>{item.name}</strong><small className="vc-direct-import-metrics">{t('directCropSelected')} {item.count}</small>{!item.error && <><small className="vc-direct-import-metrics" role="status">{t(item.waiting ? 'directCropQueued' : item.runId ? 'serverImportPreparing' : 'directCropImporting')}</small>{!item.waiting && <progress className="vc-direct-row-progress" aria-label={t('directCropImporting')} />}</>}</td><td><Tag tone="neutral">{t(item.selection.kind === 'server' ? 'serverSource' : item.selection.kind === 'local' ? 'directCropLocalSource' : 'directCropGallerySource')}</Tag></td><td><Tag tone={item.error ? 'warning' : item.waiting ? 'neutral' : 'info'}>{t(item.error ? 'serverImportPhaseFailed' : item.waiting ? 'directCropQueued' : 'serverImportPhaseRunning')}</Tag></td><td>—</td><td>—</td><td><time dateTime={item.createdAt}>{new Date(item.createdAt).toLocaleString()}</time></td><td><div className="vc-direct-row-actions">{item.error && <><Button size="sm" variant="outline" disabled={busy} onClick={() => { void start(item) }}>{t('retry')}</Button><Button size="sm" variant="ghost" disabled={busy} onClick={() => editImport(item)}>{t('directCropEditImport')}</Button><ui.Tooltip label={t('directCropDismissImport')} portal side="top"><Button size="sm" variant="ghost" className="vc-direct-batch-delete" disabled={busy} aria-label={t('directCropDismissImport') + ' ' + item.name} onClick={() => setAdmissions(previous => previous.filter(row => row.operationId !== item.operationId))}><ui.IconCloseOutlineRegular size={14} /></Button></ui.Tooltip></>}</div></td></tr>{item.error && <tr className="vc-direct-admission-notice"><td colSpan={8}><div className="vc-direct-admission-error" role="alert"><ui.IconInfoOutlineRegular size={16} /><span className="vc-direct-admission-message">{item.error}</span></div></td></tr>}</React.Fragment>)}{imports.map(item=><tr key={item.runId} data-server-import={item.runId} data-selected={checkedIds.has(item.runId)||undefined}><td className="vc-direct-select-cell"><Checkbox className="vc-direct-row-checkbox" label={t('directCropSelectBatch')+' '+item.name} checked={checkedIds.has(item.runId)} disabled={busy || item.status==='importing'} onChange={checked=>checkRow(item.runId,checked)} /></td><td><strong className="vc-direct-import-name">{item.name}</strong><small className="vc-direct-import-metrics">{t('serverImportSaved').replace('{saved}',String(item.saved)).replace('{total}',String(item.total))} · {t('serverImportReceived').replace('{size}',Math.round(item.receivedBytes / 1024) + ' KiB')}</small><progress className="vc-direct-row-progress" max={item.total} value={item.saved} aria-label={t('serverImportProgress')} />{item.status!=='importing'&&<small className="vc-direct-import-issue" title={t(item.status==='interrupted'?'serverImportInterrupted':item.errorCode==='source-protocol-error'?'serverImportChanged':'serverImportFailed')}>{t(item.status==='interrupted'?'serverImportInterrupted':item.errorCode==='source-protocol-error'?'serverImportChanged':'serverImportFailed')}</small>}</td><td><Tag tone="neutral">{t('serverQueue')}</Tag></td><td><Tag tone={item.status==='importing'?'info':'warning'}>{t(item.status==='importing'?'serverImportPhaseRunning':item.status==='interrupted'?'serverImportPhaseInterrupted':'serverImportPhaseFailed')}</Tag></td><td>—</td><td>—</td><td>—</td><td><div className="vc-direct-row-actions">{item.status!=='importing'&&<Button size="sm" variant="outline" disabled={busy} onClick={()=>{void retryImport(item.runId)}}>{t('serverImportResume')}</Button>}<Button size="sm" variant="ghost" onClick={()=>setServerOpen(true)}>{t('serverImportDetails')}</Button><ui.Tooltip label={t('directCropDelete')}><span><Button size="sm" variant="ghost" disabled={busy||item.status==='importing'} aria-label={t('directCropDelete')+' '+item.name} onClick={()=>openRemoval('single',[{...item,importOnly:true}])}><ui.IconTrashOutlineRegular size={14}/></Button></span></ui.Tooltip></div></td></tr>)}{batches.map(row => {
            const status = row.wallpaper?.status ?? row.status, attention = row.wallpaper?.attention ?? 0, passed = row.wallpaper?.passed ?? 0, cropped = row.wallpaper?.cropped ?? 0, previews = row.wallpaper?.expansionPreviews ?? 0, live = running(status)
            const completed = row.preparationPreview ? cropped + previews : row.cropTest ? cropped : row.expansionTest ? previews : passed
            return <tr key={row.runId} className="vc-direct-batch" data-run-id={row.runId} data-selected={checkedIds.has(row.runId) || undefined}>
              <td className="vc-direct-select-cell"><Checkbox className="vc-direct-row-checkbox" checked={checkedIds.has(row.runId)} label={t('directCropSelectBatch') + ' ' + row.name} disabled={busy} onChange={checked => checkRow(row.runId, checked)} /></td>
              <td><Button variant="ghost" className="vc-direct-batch-open" aria-label={t('directCropOpenBatch') + ' ' + row.name} disabled={busy} onClick={() => { setExported(null); setRoute({ runId: row.runId }) }}><span className="vc-direct-batch-name" title={row.name}>{row.name}</span></Button>{!row.preparationPreview && !row.cropTest && !row.expansionTest && !row.previewQualityReview && !row.previewCompletion && <Tag tone={row.cropProfile === 'daily' ? 'info' : 'neutral'}>{t(row.cropProfile === 'daily' ? 'directCropProfileDaily' : 'directCropProfileOppo')}</Tag>}{row.streamingIntakeOpen && <Tag tone="info">{t('directCropStreamingIntake')}</Tag>}</td>
              <td><Tag tone="neutral">{t(row.previewCompletion ? 'previewCompletionTitle' : row.preparationPreview ? 'preparationPreview' : row.previewQualityReview ? 'previewQualityReview' : row.cropTest ? 'cropTest' : row.expansionTest ? 'expansionTest' : row.origin === 'local' ? 'directCropLocalSource' : row.origin === 'server' ? 'serverSource' : row.origin === 'search' ? 'directCropSearchSource' : 'directCropGallerySource')}</Tag></td>
              <td><span className="vc-direct-batch-state"><StateDot state={status === 'created' ? 'idle' : live ? 'ongoing' : status === 'failed' ? 'error' : attention ? 'warning' : status === 'completed' && completed === row.matched ? 'done' : 'idle'} />{t(status === 'created' && row.origin === 'local' ? 'directCropQueued' : status === 'completed' && attention ? 'wallpaperAttention' : status)}</span></td>
              <td className="vc-direct-count">{row.preparationPreview || row.cropTest || row.expansionTest ? <span>{t(row.cropTest ? 'cropTestCroppedCount' : 'expansionTestPreviewCount').replace('{count}', String(completed)).replace('{total}', String(row.matched))}</span> : <><strong>{passed}</strong><span> / {row.matched}</span></>}</td><td className="vc-direct-count" data-attention={attention > 0 || undefined}>{attention}</td>
              <td><time dateTime={row.createdAt} title={new Date(row.createdAt).toLocaleString()}>{new Date(row.createdAt).toLocaleString()}</time></td>
              <td><div className="vc-direct-row-actions"><Button size="sm" variant="outline" disabled={busy} onClick={() => { setExported(null); setRoute({ runId: row.runId }) }}>{t('directCropOpenBatch')}</Button><ui.Tooltip label={t(settled(row) ? 'directCropDeleteHintShort' : 'directCropDeleteStopFirst')}><span><Button size="sm" variant="ghost" className="vc-direct-batch-delete" aria-label={t('directCropDelete') + ' ' + row.name} disabled={busy || !settled(row)} onClick={() => openRemoval('single', [row])}><ui.IconTrashOutlineRegular size={16} /></Button></span></ui.Tooltip></div></td>
            </tr>
          })}</tbody></table></div></div>
          {nextOffset !== undefined && <div className="vc-direct-table-more"><Button variant="outline" disabled={busy} onClick={() => { void more() }}>{t('directCropLoadMore')}</Button></div>}
        </> : imports.length ? null : <div className="vc-empty vc-direct-empty">
          <span className="vc-sourcing-empty-icon" aria-hidden="true"><ui.IconBrowseOutlineRegular size={20} /></span><h2>{t('directCropEmpty')}</h2><p>{t('directCropEmptyHint')}</p><p>{t('directCropHint')}</p>
          <div className="vc-direct-local-actions">
            <Button variant="primary" disabled={busy} onClick={() => { void local('file') }}>{t('directCropLocal')}</Button>
            <Button variant="outline" disabled={busy} onClick={() => { void local('folders') }}>{t('directCropLocalFolders')}</Button>
          </div>
        </div>}
      </div>}
      <Modal open={!!deleteTarget} onClose={closeDelete} title={t(deleteTarget?.mode === 'all' ? 'directCropDeleteAllTitle' : deleteTarget?.mode === 'selected' ? 'directCropDeleteSelected' : 'directCropDelete')} closeLabel={t('close')} className="vc-dialog vc-direct-delete-modal" footer={<div className="vc-direct-dialog-actions"><Button variant="outline" disabled={busy} onClick={closeDelete}>{t('cancel')}</Button><Button variant={stoppableRows.length ? 'outline' : 'primary'} disabled={busy || !removableRows.length} onClick={() => { void removeBatch() }}>{pending === 'delete' ? <StateDot state="ongoing" /> : <ui.IconTrashOutlineRegular size={16} />}{t('directCropDeleteConfirm')}</Button>{stoppableRows.length > 0 && <Button variant="primary" disabled={busy} onClick={() => { void removeBatch(true) }}>{pending === 'stop-delete' && <StateDot state="ongoing" />}{t(pending === 'stop-delete' ? 'directCropDeleteStopping' : 'directCropDeleteStopConfirm')}</Button>}</div>}>
        <div className="vc-direct-delete-content">
        <section className="vc-direct-delete-explanation"><ui.IconFolderOpenOutlineRegular size={18} /><div><p>{t('directCropDeleteHint')}</p>{deleteTarget?.mode === 'all' && <p className="vc-direct-delete-scope-note">{t('directCropDeleteAllHint')}</p>}</div></section>
        {stoppableRows.length > 0 && <p className="vc-direct-delete-scope-note">{t('directCropDeleteStopHint')}</p>}
        <div className="vc-direct-delete-summary"><div><span>{t('directCropDeleteScope')}</span><strong>{(deleteTarget?.rows.length ?? 0) + (deleteTarget?.removed ?? 0)}</strong></div><div data-removable={removableRows.length > 0 || undefined}><span>{t('directCropDeleteEligible')}</span><strong>{removableRows.length}</strong></div><div data-retained={retainedRows.length > 0 || undefined}><span>{t('directCropDeleteRetained')}</span><strong>{retainedRows.length}</strong></div></div>
        <section className="vc-direct-delete-records"><h3>{t('directCropDeleteListTitle')}</h3><ul className="vc-direct-delete-list">{deleteTarget?.rows.slice(0, configuration.limits.pageSize).map(row => <li key={row.runId} data-retained={!canRemove(row) || undefined}><ui.IconBrowseOutlineRegular size={16} /><span className="vc-direct-delete-row-name" title={row.name}>{row.name}</span><Tag tone={canRemove(row) ? 'neutral' : 'warning'}>{t(canRemove(row) ? 'directCropDeleteWillRemove' : 'directCropDeleteKeep')}</Tag></li>)}</ul></section>
        {(deleteTarget?.rows.length ?? 0) > configuration.limits.pageSize && <p className="vc-flow-muted">{t('directCropDeleteMore').replace('{count}', String(deleteTarget!.rows.length - configuration.limits.pageSize))}</p>}
        {busy && <p className="vc-direct-delete-progress" role="status">{t('directCropDeleteProgress').replace('{done}', String(deleteProgress.done)).replace('{total}', String(deleteProgress.total))}</p>}
        {deleteNotice && <p role="status">{deleteNotice}</p>}{deleteError && <p className="vc-notice" role="alert">{deleteError}</p>}
        {deleteFailures.length > 0 && <ul className="vc-direct-delete-failures">{deleteFailures.map(failure => <li key={failure.runId}>{failure.name} · {failure.message}</li>)}</ul>}
        </div>
      </Modal>
      {serverOpen && <ServerQueue saveCredential={actions.saveCredential} ready={configuration.visionConfigured} invoke={invoke} t={t} pollMs={configuration.limits.pollIntervalMs} limit={configuration.limits.maxImportFiles} onClose={() => { setServerOpen(false); refresh(value => value + 1) }} onSelected={value => choose({ kind: 'server', ...value })} onStarted={runId => { setServerOpen(false); setLoading(true); setRoute({ runId: '' }); refresh(value => value + 1) }} />}
      {galleryOpen && <GalleryPicker config={configuration} actions={actions} t={t} onClose={() => setGalleryOpen(false)} onManageAccounts={() => { setGalleryOpen(false); onManageAccounts() }} onSelect={(accountId, photos) => choose({ kind: 'gallery', accountId, photos: photos.map(photo => ({ id: photo.id, title: photo.title, width: photo.width, height: photo.height, referenceUrl: photo.referenceUrl, thumbnailUrl: photo.thumbnailUrl })) })} />}
      <Modal open={!!selection} onClose={closeImport} title={t(choosingPreparation ? 'preparationPreview' : choosingCropTest ? 'cropTest' : choosingExpansionTest ? 'expansionTest' : 'directCropImport')} closeLabel={t('close')} className="vc-dialog vc-direct-import-modal" footer={<div className="vc-direct-dialog-actions"><Button variant="outline" onClick={closeImport}>{t('cancel')}</Button><Button variant="primary" disabled={busy || !files.length || files.some(file => !!file.issue) || !name.trim() || choosingVisionSession && (files.length > configuration.limits.maxImportFiles || !cropTestCanStart) || !choosingVisionSession && !configuration.visionConfigured || !canStartWithImageRoute} onClick={() => { void start() }}>{busy && <StateDot state="ongoing" />}{t(choosingPreparation ? 'preparationPreviewStart' : choosingCropTest ? 'cropTestStart' : choosingExpansionTest ? 'expansionTestStart' : selection?.kind === 'server' ? 'serverStart' : 'directCropStart')}</Button></div>}>
        <div className="vc-direct-import-body">
          <label className="vc-direct-name" htmlFor={pageId + '-name'}><span className="vc-import-field-label">{t('directCropName')}</span><Input id={pageId + '-name'} value={name} disabled={busy} maxLength={160} onChange={event => setName(event.currentTarget.value)} /></label>
          {!choosingVisionSession && <section className="vc-import-section vc-import-profile" aria-labelledby={`${pageId}-profile-heading`}>
            <div className="vc-import-heading vc-import-profile-heading">
              <h3 id={`${pageId}-profile-heading`}>{t('directCropProfileLabel')}</h3>
              {selection?.kind === 'server'
                ? <Tag tone="neutral">{t('directCropProfileOppo')}</Tag>
                : <SegmentedTabs size="sm" label={t('directCropProfileLabel')} value={cropProfile} onChange={value => setCropProfile(directCropProfileSchema.parse(value))} items={[
                    { value: 'oppo', id: `${pageId}-profile-oppo`, panelId: `${pageId}-profile-desc`, label: t('directCropProfileOppo') },
                    { value: 'daily', id: `${pageId}-profile-daily`, panelId: `${pageId}-profile-desc`, label: t('directCropProfileDaily') },
                  ]} />}
            </div>
            <p id={`${pageId}-profile-desc`} className="vc-settings-description">{t(selection?.kind === 'server' ? 'directCropProfileServerLocked' : effectiveCropProfile === 'daily' ? 'directCropProfileDailyHint' : 'directCropProfileOppoHint')}</p>
          </section>}
          <section className="vc-import-section" aria-labelledby={`${pageId}-originals-heading`}>
            <div className="vc-import-heading vc-direct-originals-heading">
              <div className="vc-direct-originals-title">
                <h3 id={`${pageId}-originals-heading`}>{t('directCropSelected')}</h3>
                <Tag tone="neutral">{files.length}</Tag>
                {selection?.kind === 'local' && files.length > 1 && files.some(file => file.size !== undefined) && <span className="vc-direct-originals-size">{sizeLabel(files.reduce((sum, file) => sum + (file.size ?? 0), 0))}</span>}
              </div>
              {selection?.kind === 'local' && <div className="vc-direct-local-actions">
                <Button size="sm" variant="outline" disabled={busy} onClick={() => { void local('file') }}><ui.IconPlusOutlineRegular size={14} />{t('directCropAddLocalFiles')}</Button>
                <Button size="sm" variant="outline" disabled={busy} onClick={() => { void local('folders') }}><ui.IconFolderOpenOutlineRegular size={14} />{t('directCropAddLocalFolders')}</Button>
              </div>}
            </div>
            {files.length > 0 && <div className="vc-direct-import-list" role="list" aria-label={t('directCropSelected')}>{files.map(file => <div role="listitem" key={file.id} data-invalid={!!file.issue}><ui.IconBrowseOutlineRegular className="vc-direct-file-icon" size={16} /><div className="vc-direct-file"><span title={selection?.kind === 'local' ? file.id : file.name}>{file.name}</span>{file.size !== undefined && <small>{sizeLabel(file.size)}</small>}{file.issue && <p role="alert">{file.issue}</p>}</div><Button size="sm" variant="ghost" className="vc-direct-file-remove" disabled={busy} aria-label={t('directCropRemove') + ' ' + file.name} onClick={() => setSelection(previous => { if (!previous) return null; if (previous.kind === 'local') return { ...previous, files: previous.files.filter(item => item.path !== file.id) }; if (previous.kind === 'gallery') return { ...previous, photos: previous.photos.filter(item => item.id !== file.id) }; return { ...previous, photos: previous.photos.filter(item => item.id !== file.id) } })}><ui.IconTrashOutlineRegular size={14} /></Button></div>)}</div>}
            <p className="vc-settings-description">{selection?.kind === 'local' ? t('directCropFileHint').replace('{limit}', sizeLabel(configuration.limits.maxImportBytes)) : t(selection?.kind === 'server' ? 'serverImportHint' : 'directCropOriginalHint')}</p>
            {selection?.kind === 'local' && files.length > configuration.limits.maxImportFiles && <p className="vc-settings-description">{t(choosingPreparation ? 'preparationPreviewBatchLimit' : choosingCropTest ? 'cropTestBatchLimit' : choosingExpansionTest ? 'expansionTestBatchLimit' : 'directCropQueueHint')}</p>}
            {pending === 'pick' && <p className="vc-import-status-note" role="status"><StateDot state="ongoing" /> {t('directCropReadingLocal')}</p>}
            {selection?.kind === 'local' && error && <p className="vc-notice" role="alert">{error}</p>}
          </section>
          <section className="vc-import-section vc-import-runtime" aria-label={t('cropTestWorkspace')}>
            <div className="vc-image-route-fields vc-import-runtime-fields">
              <label className="vc-import-workspace-field"><span className="vc-import-field-label">{t('cropTestWorkspace')}</span><SelectField matchAnchorWidth menuClassName="vc-import-workspace-menu" label={t('cropTestWorkspace')} value={cropTestWorkspace ?? ''} disabled={busy || !cropTestOptions?.workspaces.length}
                options={(cropTestOptions?.workspaces ?? []).map(workspace => ({ value: workspace.id, label: `${workspace.title} · ${workspace.path}` }))}
                onChange={setSelectedWorkspace} /></label>
              <label className="vc-import-effort-field"><span className="vc-import-field-label">{t('directCropReasoningEffort')}</span><SelectField matchAnchorWidth label={t('directCropReasoningEffort')} value={effectiveReasoningEffort} disabled={busy}
                options={[
                  { value: 'high', label: t('directCropReasoningEffortHigh') },
                  { value: 'medium', label: t('directCropReasoningEffortMedium') },
                  { value: 'low', label: t('directCropReasoningEffortLow') },
                ]}
                onChange={value => {
                  const next = reasoningEffortSchema.parse(value)
                  if (effectiveCropProfile === 'daily') setDailyReasoningEffort(next)
                  else setReasoningEffort(next)
                }} /></label>
              {choosingVisionSession && <label className="vc-image-model-field"><span className="vc-import-field-label">{t('cropTestModel')}</span><SelectField matchAnchorWidth label={t('cropTestModel')} value={cropTestModel ? cropModelKey(cropTestModel) : ''} disabled={busy || !cropTestOptions?.models.length}
                options={(cropTestOptions?.models ?? []).map(option => ({ value: cropModelKey(option), label: option.label }))}
                onChange={key => { const option = cropTestOptions?.models.find(candidate => cropModelKey(candidate) === key); if (option) setCropTest(previous => ({ ...previous, model: { provider: option.provider, model: option.model } })) }} /></label>}
              {!cropTestOptions && !cropTestOptionsError && <p className="vc-image-model-field vc-import-status-note" role="status"><StateDot state="ongoing" /> {t('cropTestOptionsLoading')}</p>}
              {cropTestOptions && !cropTestOptions.workspaces.length && <p className="vc-image-model-field vc-import-status-note" role="status">{t('directCropWorkspaceRequired')}</p>}
              {choosingVisionSession && cropTestOptions && !cropTestCanStart && <p className="vc-image-model-field vc-import-status-note" role="status">{t('cropTestModelRequired')}</p>}
              {cropTestOptionsError && <p className="vc-image-model-field vc-import-status-note vc-import-status-error" role="alert">{t('cropTestOptionsError')} <Button size="sm" variant="ghost" onClick={() => retryCropTestOptions(value => value + 1)}>{t('retry')}</Button></p>}
            </div>
          </section>
          {choosingPreparation && <section className="vc-import-section vc-import-preparation">
            <Checkbox checked={allowPreparationGeneration} label={t('preparationPreviewAllowGeneration')} disabled={busy} onChange={setAllowPreparationGeneration} />
            <p className="vc-settings-description">{t('preparationPreviewScope')}</p>
          </section>}
          {needsImageRoute && <section className="vc-import-section vc-import-generation" aria-labelledby={`${pageId}-generation-heading`}>
            <div className="vc-import-heading"><h3 id={`${pageId}-generation-heading`}>{t('imageGenerationBatchTitle')}</h3></div>
            <div className="vc-image-route-fields">
              {choosingExpansionTest && <p className="vc-image-model-field vc-settings-description">{t('expansionTestScope')}</p>}
              <label><span className="vc-import-field-label">{t('imageGenerationSource')}</span><SelectField matchAnchorWidth label={t('imageGenerationSource')} value={imageRoute.imageProvider} disabled={busy || !imageCatalog || useCodexRoute} options={(imageCatalog?.options.providers ?? []).map(provider => ({ value: provider.id, label: provider.name }))} onChange={imageProvider => setImageRoute(imagePreferences.providers[imageProvider] ?? { imageProvider, imageSourceId: '', imageModel: '' })} /></label>
              <label><span className="vc-import-field-label">{t(imageRoute.imageProvider === 'visual-curator-openai' ? 'imageGenerationApiKey' : 'imageGenerationCodexAccount')}</span><SelectField matchAnchorWidth label={t('imageGenerationAccount')} value={imageRoute.imageSourceId} disabled={busy || !imageOptions} options={[...(!choosingPreparation && imageRoute.imageProvider === 'autoflow-codex' ? [{ value: '', label: t('imageGenerationAutomaticAccount') }] : []), ...(imageOptions?.providers.find(provider => provider.id === imageRoute.imageProvider)?.sources ?? []).map(source => ({ value: source.id, label: `${source.name}${!source.available ? ` · ${t('unconfigured')}` : source.modelError ? ` · ${t('modelsLoadError')}` : ''}` }))]} onChange={imageSourceId => { const route = { imageProvider: imageRoute.imageProvider, imageSourceId }; setImageRoute({ ...route, imageModel: imageModelsForRoute(imageOptions, route).some(model => model.id === imageRoute.imageModel) ? imageRoute.imageModel : defaultImageModel(imageOptions, route) }) }} /></label>
              <label className="vc-image-model-field"><span className="vc-import-field-label">{t('wallpaperImageModel')}</span><SelectField matchAnchorWidth label={t('wallpaperImageModel')} value={imageRoute.imageModel} disabled={busy || !imageOptions} options={[...(choosingPreparation ? [] : [{ value: '', label: t('wallpaperAutomaticModel') }]), ...imageModelsForRoute(imageOptions, imageRoute).map(model => ({ value: model.id, label: model.name }))]} onChange={imageModel => setImageRoute({ ...imageRoute, imageModel })} /></label>
              {!imageOptions && !imageOptionsError && <p className="vc-image-model-field vc-import-status-note" role="status"><StateDot state="ongoing" /> {t('directCropImageOptionsLoading')}</p>}
              {imageOptionsError && <p className="vc-image-model-field vc-import-status-note vc-import-status-error" role="alert">{t('imageGenerationLoadError')} <Button size="sm" variant="ghost" onClick={() => retryImageOptions(value => value + 1)}>{t('retry')}</Button></p>}
            </div>
          </section>}
          {selection?.kind !== 'local' && error && <p className="vc-notice" role="alert">{error}</p>}
        </div>
      </Modal>
    </section>
  }
}
