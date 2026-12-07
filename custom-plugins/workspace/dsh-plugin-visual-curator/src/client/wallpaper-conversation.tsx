/** @jsxRuntime classic */
/** @jsx React.createElement */
/** @jsxFrag React.Fragment */
/** Project recorded wallpaper requests and receipts into readable native Chat rows. */
import type {} from '@deepseek-ai/dsh-agent-preset-registry/types'
import type { ChatNode } from '@deepseek-ai/dsh-client-ui-chat/client'
import type { ConversationNodeDefinition } from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { PropsRenderFactories, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import { isAppendSurfaceEvent } from '@deepseek-ai/dsh-session/surface'
import * as z from 'zod'
import {
  WALLPAPER_PREPARATION_PRESET, wallpaperDispatchTool, wallpaperNativeReceiptSchema, wallpaperPreparationRequestPrefix,
  wallpaperRequestMarker, wallpaperSpecialistPresets, type WallpaperNativeReceipt,
} from '../shared/wallpaper-preparation-session.ts'
import {
  wallpaperPreparationEdgesSchema, wallpaperPreparationExpansionSchema, wallpaperPreparationObservationSchema,
} from '../shared/wallpaper-preparation-schemas.ts'
import type { WorkbenchText } from './workbench-locale.ts'
import type { WallpaperPreparationChatView } from '../shared/wallpaper.ts'
import type { createWallpaperChatProgress } from './wallpaper-chat-progress.ts'

const stages = {
  observation: 'preparationChatObservation', edges: 'preparationChatEdges',
  'calibrate-observation': 'preparationChatCalibration', 'placement-edges': 'preparationChatPlacement',
  'critical-safety-edges': 'preparationChatSafety', expansion: 'preparationChatExpansion',
} as const
const family = z.custom<keyof typeof stages>(value => typeof value === 'string' && Object.hasOwn(stages, value))
const sourceSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('user'), rpcId: z.string().optional() }),
  z.object({ kind: z.literal('agent-message'), senderSessionId: z.string() }),
])

/** @param id Persisted wallpaper work request. @returns The admitted image, revision, and role encoded in its identity. */
export function describeWallpaperPreparationRequest(id: string) {
  const parts = /^vc-prepare:([^:\s]+):([^:\s]+):([1-9]\d*):([a-z-]+):[1-9]\d*$/.exec(id)
  if (!parts) return
  const [, runId, sourceImageVersionId, revision, kind] = parts
  const stage = family.safeParse(kind).data
  if (stage && runId && sourceImageVersionId && revision) return {
    id, stage, role: stage === 'expansion' ? 'expansion' as const : 'crop' as const,
    runId, sourceImageVersionId, revision: Number(revision), imageKey: `visual-curator:${runId}:${sourceImageVersionId}:${revision}`,
  }
}

type RequestProps = PropsRuntime<'conversation.chat.input.presentation'>
type RequestOwner = Pick<RequestProps, 'input' | 'agentPreset' | 'parentSessionId'>
type WallpaperChatInput = Pick<RequestOwner['input'], 'content' | 'source'>

const batchBindingSource = z.object({ kind: z.literal('visual-curator-batch'), update: z.object({ kind: z.literal('binding') }) })

/** @param owner Original native input and its parent. @returns A match only for root batch startup bookkeeping. */
export function selectWallpaperBatchStartup(owner: RequestOwner) {
  return !owner.parentSessionId && batchBindingSource.safeParse(owner.input.source).success ? { kind: 'batch-startup' as const } : null
}

function readRequest(input: WallpaperChatInput) {
  const marker = input.content.find(block => block.type === 'text' && block.text.startsWith(wallpaperRequestMarker))
  if (marker?.type !== 'text') return null
  const request = describeWallpaperPreparationRequest(marker.text.slice(wallpaperRequestMarker.length))
  const source = sourceSchema.safeParse(input.source).data
  return request && source ? { request, source } : null
}

/** @param owner Recorded input and its native session. @returns The admitted workflow stage, or null for standard Chat. */
export function selectWallpaperChatRequest(owner: Omit<RequestOwner, 'input'> & { input: WallpaperChatInput }) {
  const candidates = readRequest(owner.input)
  if (!candidates) return null
  const { request, source } = candidates
  if (!owner.parentSessionId && owner.agentPreset === WALLPAPER_PREPARATION_PRESET && source.kind === 'user'
    && source.rpcId?.startsWith(`${wallpaperPreparationRequestPrefix}${request.id}:`)) {
    return { ...request, direction: 'lead' as const }
  }
  if (!owner.parentSessionId || (owner.agentPreset !== WALLPAPER_PREPARATION_PRESET && owner.agentPreset !== wallpaperSpecialistPresets[request.role])) return null
  if (source.kind === 'agent-message') {
    return source.senderSessionId === owner.parentSessionId ? { ...request, direction: 'specialist' as const, relayed: true } : null
  }
  return source.rpcId === undefined ? { ...request, direction: 'specialist' as const } : null
}

function isRecordedRequest(input: WallpaperChatInput) {
  const candidates = readRequest(input)
  if (!candidates) return false
  const { request, source } = candidates
  if (source.kind === 'user' && source.rpcId !== undefined) {
    return source.rpcId.startsWith(`${wallpaperPreparationRequestPrefix}${request.id}:`)
  }
  // A forwarded specialist input may have one native relay header preceding the protocol block.
  const marker = input.content.findIndex(block => block.type === 'text' && block.text === wallpaperRequestMarker + request.id)
  return (marker === 0 || (source.kind === 'agent-message' && marker === 1))
    && input.content[marker + 1]?.type === 'text' && input.content.slice(marker + 2).some(block => block.type === 'image')
}

/** @param owner Recorded input and its native session. @returns A match only when a separate process row owns this input. */
export function selectOwnedWallpaperChatRequest(owner: RequestOwner) {
  return isRecordedRequest(owner.input) ? selectWallpaperChatRequest(owner) : null
}

type RecordedRequest = NonNullable<ReturnType<typeof describeWallpaperPreparationRequest>>
type ReceiptEvidence = { receipt: WallpaperNativeReceipt; request: Pick<RecordedRequest, 'stage'> }
type ReceiptState = ReceiptEvidence & { request: RecordedRequest }
declare module '@deepseek-ai/dsh-client-ui-chat/client' {
  interface ChatNodeDataMap {
    /** Workflow input projected inside the native tool process. */
    'visual-curator-wallpaper-request': WallpaperChatInput
    /** Durable evidence as returned to the Lead or saved in the specialist. */
    'visual-curator-wallpaper-receipt': ReceiptState
  }
}

/** Render the saved request with the reasoning and tool activity it started. */
export const wallpaperRequestDefinition: ConversationNodeDefinition<WallpaperChatInput | null> = {
  kind: 'visual-curator-wallpaper-request', target: 'chat',
  match(event) {
    return event.type === 'user/message' && isAppendSurfaceEvent(event) && isRecordedRequest(event.data)
      ? { id: event.data.id, role: 'start' } : null
  },
  start(_context, match) {
    if (match.event.type !== 'user/message') return null
    return { content: match.event.data.content, source: match.event.data.source }
  },
  update: context => context.state,
  buildViewNode(context) {
    if (!context.start || !context.state) return null
    const request = readRequest(context.state)?.request
    if (!request) return null
    const node: ChatNode<'visual-curator-wallpaper-request'> = {
      key: context.key, kind: 'visual-curator-wallpaper-request', id: context.id, target: 'chat', data: context.state,
      anchorSeq: context.start.event.seq + 0.01, location: context.start.location, visibility: 'visible', compactTurnProcess: true,
      turnProcessGroup: { key: request.imageKey, sectionKey: request.id },
    }
    return node
  },
}

/** Attribute each accepted tool result to the image's native Chat disclosure. */
export const wallpaperReceiptDefinition: ConversationNodeDefinition<ReceiptState | null> = {
  kind: 'visual-curator-wallpaper-receipt', target: 'chat',
  match(event) {
    if (event.type !== 'tool/result' || !isAppendSurfaceEvent(event) || event.data.message.isError) return null
    const receipt = wallpaperNativeReceiptSchema.safeParse(event.data.meta).data
    return receipt ? { id: receipt.requestId, role: 'start' } : null
  },
  start(_context, match) {
    if (match.event.type !== 'tool/result') return null
    const receipt = wallpaperNativeReceiptSchema.parse(match.event.data.meta)
    const request = describeWallpaperPreparationRequest(receipt.requestId)
    return request ? { receipt, request } : null
  },
  update: context => context.state,
  buildViewNode(context) {
    if (!context.start || !context.state) return null
    const node: ChatNode<'visual-curator-wallpaper-receipt'> = {
      key: context.key, kind: 'visual-curator-wallpaper-receipt', id: context.id, target: 'chat', data: context.state,
      anchorSeq: context.start.event.seq, location: context.start.location, groupTree: 'turn', visibility: 'visible', compactTurnProcess: true,
      turnProcessGroup: { key: context.state.request.imageKey, sectionKey: context.state.request.id, sectionMember: 'evidence' },
    }
    return node
  },
}

type ImageGroupPart = 'logical-process-heading' | 'logical-process-summary' | 'logical-process-actions'
  | 'logical-section-heading' | 'logical-section-summary'
type ProgressReader = ReturnType<typeof createWallpaperChatProgress>
type GroupRenderer = { t: WorkbenchText; groupPart?: ImageGroupPart; readPreparation: ProgressReader }
type SelectedRequest = NonNullable<ReturnType<typeof selectWallpaperChatRequest>>
type RequestCardProps = Pick<RequestProps, 'loadImage'> & PropsRenderFactories & {
  t: WorkbenchText
  input: WallpaperChatInput
  matched: SelectedRequest
}
type RequestNodeProps = Pick<PropsRuntime<'conversation.chat.node', 'visual-curator-wallpaper-request'>,
  'node' | 'sessionId' | 'useSessions' | 'useSession' | 'loadImage'> & PropsRenderFactories & GroupRenderer
type ReceiptCardProps = Pick<PropsRuntime<'conversation.chat.node', 'visual-curator-wallpaper-receipt'>,
  'node' | 'sessionId'> & GroupRenderer
type ProcessStatusProps = PropsRuntime<'conversation.chat.process.status'> & { t: WorkbenchText }

const roleCopy = { crop: 'preparationChatCropRole', expansion: 'preparationChatExpansionRole' } as const
const findingCopy = { clear: 'preparationChatClear', 'contains-subject': 'preparationChatObstructed', unknown: 'preparationChatUncertain' } as const

const evidenceLabels = new Map<string, Parameters<WorkbenchText>[0]>([
  ['original', 'preparationChatOriginalEdge'], ['discard', 'preparationChatDiscardStrip'], ['safe', 'preparationChatOutsideSafeArea'],
])
const evidenceSides = new Map<string, Parameters<WorkbenchText>[0]>([
  ['top', 'preparationChatTop'], ['right', 'preparationChatRight'], ['bottom', 'preparationChatBottom'], ['left', 'preparationChatLeft'],
])

/** @param name Recorded attachment name. @param t Workbench locale. @returns The original or evidence strip's user-facing label. */
export function wallpaperEvidenceImageLabel(name: string | undefined, t: WorkbenchText): string {
  if (name && /^original(?:\.[a-z0-9]+)?$/u.test(name)) return t('wallpaperHistoryOriginal')
  const match = name?.match(/^(original|discard|safe)-(top|right|bottom|left)\.png$/u)
  if (match?.[1] && match[2]) {
    const kind = evidenceLabels.get(match[1])
    const side = evidenceSides.get(match[2])
    if (kind && side) return `${t(kind)} · ${t(side)}`
  }
  return name ?? t('chatImage')
}

function receiptSummary({ receipt, request }: ReceiptEvidence) {
  if (request.stage === 'observation' || request.stage === 'calibrate-observation') {
    const value = wallpaperPreparationObservationSchema.safeParse(receipt.proposal).data
    return { headline: value?.subject, detail: value?.evidence, observationMode: value?.mode, subjects: value?.objectRoles
      .filter(object => object.role === 'primary').map(object => object.name) }
  }
  if (request.stage === 'expansion') {
    const value = wallpaperPreparationExpansionSchema.safeParse(receipt.proposal).data
    return { headline: value?.summary, detail: value?.backgroundBrief.setting }
  }
  const value = wallpaperPreparationEdgesSchema.safeParse(receipt.proposal).data
  const findings = value?.findings
  const attention = findings?.find(row => row.result !== 'clear')
  return { headline: attention?.part, detail: value?.summary, findings, attention }
}

/** @param value Saved model evidence. @param limit Maximum characters in the condensed result. @returns The first sentence, shortened at a clause boundary when possible. */
export function shortWallpaperSummary(value: string, limit = 180) {
  const text = value.trim().replace(/\s+/gu, ' ')
  const first = text.split(/(?<=[。！？])\s*|(?<=[.!?])\s+/u, 1)[0] ?? text
  if (first.length <= limit) return first.replace(/[。.!?！？]+$/u, '')
  const prefix = first.slice(0, limit - 1)
  const clause = prefix.search(/[,，;；](?!.*[,，;；])/u)
  return (clause >= limit / 2 ? prefix.slice(0, clause) : prefix).trimEnd() + '…'
}

type ImageProgress = WallpaperPreparationChatView['items'][number]
type ImagePresentation = { activity: string; outcome?: string; state?: 'active' | 'saved' | 'attention' }

/** @param view Saved batch lifecycle. @param item Current image revision. @param t Workbench locale. @returns Current step and a summary only for a settled image. */
export function wallpaperImagePresentation(view: WallpaperPreparationChatView, item: ImageProgress, t: WorkbenchText): ImagePresentation {
  const { status, phase } = item
  if (item.previewId && status === 'crop-ready' && phase === 'crop-ready') {
    return { activity: t('preparationChatComplete'), outcome: t('preparationChatImageCropped'), state: 'saved' }
  }
  if (item.previewId && status === 'expansion-ready' && phase === 'expansion-ready') {
    return { activity: t('preparationChatComplete'), outcome: t(item.reused ? 'preparationChatImageReused' : 'preparationChatImageExpanded'), state: 'saved' }
  }
  if (status === 'needs-review') {
    if (phase === 'waiting-generation') {
      const key = item.reason === 'preparation-generation-route-required' ? 'preparationChatImageNeedsRoute'
        : item.reason === 'preparation-batch-generation-limit' ? 'preparationChatImageGenerationLimit' : 'preparationChatImageWaiting'
      return { activity: t('preparationPreviewWaitingGeneration'), outcome: t(key), state: 'attention' }
    }
    const key = phase === 'source-clipped' ? 'preparationChatImageClipped'
      : phase === 'needs-evidence' ? 'preparationChatImageNeedsEvidence' : 'preparationChatImageHeld'
    return { activity: t('preparationChatHeld'), outcome: t(key), state: 'attention' }
  }
  if (status === 'cancelled' || view.status === 'cancelled') {
    return { activity: t('preparationChatCancelled'), outcome: t('preparationChatImageCancelled'), state: 'attention' }
  }
  if (status === 'technical-failed' || phase === 'failed' || view.status === 'failed') {
    return { activity: t('preparationChatFailed'), outcome: t('preparationChatImageFailed'), state: 'attention' }
  }
  if (view.status === 'paused' || view.status === 'pausing') return { activity: t('preparationChatPaused') }
  if (view.status === 'interrupted') return { activity: t('preparationChatInterrupted') }
  if (view.status === 'cancelling') return { activity: t('preparationChatStopping') }
  if (status === 'queued' || phase === 'queued' || view.status === 'created') return { activity: t('preparationChatQueued') }
  if (view.status === 'completed') return { activity: t('preparationChatStatusUnavailable') }
  const request = item.requestId && describeWallpaperPreparationRequest(item.requestId)
  const step = request ? stages[request.stage]
    : phase === 'cropping' ? 'preparationChatCropping'
      : phase === 'observing' ? 'preparationChatObservation'
        : phase === 'checking' ? 'preparationChatEdges'
          : item.generationPending ? 'preparationChatGenerating' : 'preparationChatComposing'
  return { activity: t('preparationChatActiveStep').replace('{step}', () => t(step)), state: 'active' }
}

function outcomeSummary(state: ReceiptEvidence, detail: ReturnType<typeof receiptSummary>, t: WorkbenchText) {
  if (detail.findings) {
    const total = detail.findings.length
    const blocked = detail.findings.filter(row => row.result === 'contains-subject').length
    const pending = detail.findings.filter(row => row.result === 'unknown').length
    const outcome = blocked && pending ? 'preparationChatEdgesMixed'
      : blocked ? 'preparationChatEdgesBlocked'
        : pending ? 'preparationChatEdgesPending' : 'preparationChatEdgesClear'
    return t(outcome).replace('{count}', String(total)).replace('{blocked}', String(blocked)).replace('{pending}', String(pending))
  }
  const headline = detail.headline
  if (!headline) return t('preparationChatEvidenceSaved')
  if (state.request.stage === 'expansion') return t('preparationChatExpansionSummary')
  const subject = detail.subjects?.length ? detail.subjects.join(t('preparationChatListSeparator')) : headline
  const key = detail.observationMode === 'uncertain' ? 'preparationChatObservationPending'
    : state.request.stage === 'calibrate-observation' ? 'preparationChatCalibrated' : 'preparationChatObserved'
  return t(key).replace('{subject}', () => shortWallpaperSummary(subject))
}

/** @param state Recorded evidence for this stage. @param t Workbench locale. @returns Details and the concise outcome grounded in the receipt. */
export function wallpaperStagePresentation(state: ReceiptEvidence, t: WorkbenchText) {
  const detail = receiptSummary(state)
  const describe = (value: string) => value.replace(/\s+/gu, ' ').trim()
  const paragraphs = [
    ...detail.headline && !detail.findings && !describe(detail.detail ?? '').includes(describe(detail.headline)) ? [detail.headline] : [],
    ...detail.detail ? [detail.detail] : [],
  ]
  return { ...detail, paragraphs, summary: outcomeSummary(state, detail, t) }
}

/** @param React Shared client runtime. @param ui Native controls. @returns Native Chat rows and their per-image presentation. */
export function createWallpaperConversationRows(React: typeof import('react'), ui: typeof import('@deepseek-ai/dsh-client-ui-primitives/client')) {
  function StageHeading({ stage, t }: { stage: RecordedRequest['stage']; t: WorkbenchText }) {
    const Icon = stage === 'expansion' ? ui.IconSparkleRegular
      : stage === 'observation' || stage === 'calibrate-observation' ? ui.IconSearchOutlineRegular
        : ui.IconChecklistOutlineRegular
    return <span className="vc-wallpaper-stage-heading">
      <Icon size={16} aria-hidden />
      <span>{t(stages[stage])}</span>
    </span>
  }

  function PhotoImagePreview({ imageVersionId, kind, t }: { imageVersionId: string; kind: 'original' | 'safe-area'; t: WorkbenchText }) {
    const [failed, setFailed] = React.useState(false)
    const [preview, setPreview] = React.useState(false)
    const original = kind === 'original'
    const label = t(original ? 'wallpaperHistoryOriginal' : 'preparationChatSafeArea')
    const enlarge = t(original ? 'preparationChatPreviewOriginal' : 'preparationChatPreviewSafeArea')
    const src = `/api/visual-curator/resource?${new URLSearchParams({ imageVersionId })}`
    return <figure className="vc-wallpaper-photo-preview">
      {failed ? <div className="vc-wallpaper-photo-unavailable">
        <span role="status">{t('galleryPreviewError')}</span>
        <ui.Button size="sm" variant="ghost" onClick={() => setFailed(false)}>{t('retry')}</ui.Button>
      </div> : <button type="button" className="vc-wallpaper-photo-preview-trigger" aria-label={enlarge} onClick={() => setPreview(true)}>
        <img data-wallpaper-original={original || undefined} data-wallpaper-preview={kind}
          alt={label} src={src} onError={() => setFailed(true)} />
      </button>}
      <figcaption>{label}</figcaption>
      {preview && <ui.ImageLightbox src={src} alt={label} labels={{ dialog: enlarge, close: t('close') }}
        loadingLabels={{ loading: t('galleryPreviewLoading'), error: t('galleryPreviewError'), retry: t('retry') }} onClose={() => setPreview(false)} />}
    </figure>
  }

  function PhotoPreviews({ originalId, safeAreaId, t }: { originalId: string; safeAreaId: string | undefined; t: WorkbenchText }) {
    const [open, setOpen] = React.useState(false)
    const id = React.useId()
    const label = t('preparationChatImages')
    return <div className="vc-wallpaper-image-actions" data-wallpaper-image-actions={originalId}>
      <button type="button" className="vc-wallpaper-chat-disclosure" aria-expanded={open} aria-controls={id}
        data-wallpaper-gallery-trigger onClick={() => setOpen(current => !current)}>
        <ui.IconChevronRightOutlineRegular className="vc-wallpaper-chat-chevron" size={14} aria-hidden />
        {label}
      </button>
      <ui.AnimatedCollapse id={id} open={open}>
        {open && <div className="vc-wallpaper-gallery vc-wallpaper-photo-gallery" data-wallpaper-gallery role="region" aria-label={label} tabIndex={0}
          onKeyDown={event => {
            const gallery = event.currentTarget
            if (event.target !== gallery || gallery.scrollWidth <= gallery.clientWidth || (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight')) return
            event.preventDefault()
            gallery.scrollBy({ left: event.key === 'ArrowLeft' ? -gallery.clientWidth : gallery.clientWidth })
          }}>
          <PhotoImagePreview key={originalId} imageVersionId={originalId} kind="original" t={t} />
          {safeAreaId && <PhotoImagePreview key={safeAreaId} imageVersionId={safeAreaId} kind="safe-area" t={t} />}
        </div>}
      </ui.AnimatedCollapse>
    </div>
  }

  function ImageProcess({ request, sessionId, groupPart, readPreparation, t }: Required<GroupRenderer> & {
    request: ReceiptState['request']; sessionId: string
  }) {
    const { runId, sourceImageVersionId, revision } = request
    const subscribe = React.useCallback((listener: () => void) => readPreparation.subscribe(runId, sessionId, listener), [readPreparation, runId, sessionId])
    const getSnapshot = React.useCallback(() => readPreparation.get(runId, sessionId), [readPreparation, runId, sessionId])
    const progress = React.useSyncExternalStore(subscribe, getSnapshot)
    const view = progress.view
    const item = view?.items.find(row => row.sourceImageVersionId === sourceImageVersionId && row.revision === revision)
    const presentation = item && view ? wallpaperImagePresentation(view, item, t) : undefined
    const label = item ? t('preparationChatImage').replace('{number}', String(item.number)) : t('preparationChatImageDetails')
    if (groupPart === 'logical-process-actions') {
      return <PhotoPreviews originalId={sourceImageVersionId} safeAreaId={item?.safeAreaImageVersionId} t={t} />
    }
    if (groupPart === 'logical-process-summary') {
      if (!presentation?.outcome || !item) return null
      const subjects = item.subjects.join(t('preparationChatListSeparator'))
      return <p className="vc-wallpaper-image-summary" data-wallpaper-image-summary={item.phase}>
        {subjects && <span className="vc-wallpaper-image-summary-subject">
          {t('preparationChatImageSubject').replace('{subjects}', () => shortWallpaperSummary(subjects, 90))}{' '}
        </span>}
        {presentation.outcome}
      </p>
    }
    return <span className="vc-wallpaper-image-heading" data-wallpaper-image-heading={request.imageKey}>
      <strong>{label}</strong>{' '}
      <span className="vc-wallpaper-image-status" data-state={progress.unavailable && !presentation?.outcome ? undefined : presentation?.state}>
        {progress.unavailable && !presentation?.outcome ? t('preparationChatStatusUnavailable')
          : presentation?.activity ?? t(view ? 'preparationChatStatusUnavailable' : 'preparationChatLoadingStatus')}
      </span>
    </span>
  }

  function RequestNode({ node, sessionId, useSessions, useSession, groupPart, readPreparation, ...props }: RequestNodeProps) {
    const parentSessionId = useSession(state => state.subagent?.address.parentSessionId)
    const agentPreset = useSessions(snapshot => snapshot.byId[sessionId]?.projectionValues?.agentPreset)
    const matched = selectWallpaperChatRequest({
      input: node.data, agentPreset: typeof agentPreset === 'string' ? agentPreset : undefined, parentSessionId,
    })
    if (!matched) return null
    if (groupPart === 'logical-section-heading') return <StageHeading stage={matched.stage} t={props.t} />
    if (groupPart === 'logical-section-summary') return null
    if (groupPart) return <ImageProcess request={matched} sessionId={sessionId} groupPart={groupPart} readPreparation={readPreparation} t={props.t} />
    if ('relayed' in matched) {
      return <div data-wallpaper-chat="request">
        <RequestImages {...props} input={node.data} originalId={matched.sourceImageVersionId} />
      </div>
    }
    return <RequestCard {...props} input={node.data} matched={matched} />
  }

  function RequestImages({ input, originalId, loadImage, renderFactorySlot, t }: Pick<RequestCardProps, 'input' | 'loadImage' | 'renderFactorySlot' | 't'> & {
    originalId: string
  }) {
    const region = React.useRef<HTMLDivElement>(null)
    const [hasOriginalGallery, setHasOriginalGallery] = React.useState(false)
    React.useLayoutEffect(() => {
      const gallery = region.current?.closest('[data-chat-logical-process]')
        ?.querySelector<HTMLElement>('[data-wallpaper-image-actions]')
      setHasOriginalGallery(gallery?.dataset.wallpaperImageActions === originalId)
    }, [originalId])
    const images = input.content.flatMap(block => block.type === 'image'
      && (!hasOriginalGallery || block.attachment.name !== 'original') ? [block.attachment] : [])
    return <div ref={region} {...images.length > 0 ? {
      className: 'vc-wallpaper-gallery vc-wallpaper-evidence-images',
      role: 'region', 'aria-label': t('preparationChatImages'), tabIndex: 0,
    } : { hidden: true }}>
      {images.map((attachment, index) => {
        const label = wallpaperEvidenceImageLabel(attachment.name, t)
        return <figure key={`${attachment.attachmentId}-${index}`}>
          {renderFactorySlot('conversation.images.content', { images: [{ attachment, label }], loadImage, align: 'start', thumbnail: true })}
          <figcaption>{label}</figcaption>
        </figure>
      })}
    </div>
  }

  function RequestCard({ input, loadImage, matched, renderFactorySlot, t }: RequestCardProps) {
    const [open, setOpen] = React.useState(false)
    const id = React.useId()
    const hasImages = input.content.some(block => block.type === 'image')
    const lead = matched.direction === 'lead'
    const detailLabel = t(hasImages ? 'preparationChatRequestDetails' : 'preparationChatDispatchDetails')
    return <section className="vc-wallpaper-chat" data-wallpaper-chat={lead ? 'dispatch' : 'request'}>
      <span className="vc-wallpaper-chat-icon" aria-hidden><ui.IconPaperPlaneOutlineRegular size={16} /></span>
      <div className="vc-wallpaper-chat-main">
        <div className="vc-wallpaper-chat-row">
          <button type="button" className="vc-wallpaper-chat-disclosure" title={detailLabel} aria-expanded={open} aria-controls={id} onClick={() => setOpen(current => !current)}>
            <span><strong>{t(lead ? 'preparationChatDispatch' : 'preparationChatReceive')}</strong>{' '}<span className="vc-wallpaper-chat-meta">· {t(roleCopy[matched.role])}</span></span>
            <ui.IconChevronRightOutlineRegular className="vc-wallpaper-chat-chevron" size={12} aria-hidden />
            <span className="vc-wallpaper-chat-sr-only">{detailLabel}</span>
          </button>
        </div>
        <ui.AnimatedCollapse id={id} open={open}>
          <div className="vc-wallpaper-chat-expanded">
            {open && hasImages && <RequestImages input={input} originalId={matched.sourceImageVersionId}
              loadImage={loadImage} renderFactorySlot={renderFactorySlot} t={t} />}
            <pre>{input.content.flatMap(block => block.type === 'text' ? [block.text] : []).join('\n\n')}</pre>
          </div>
        </ui.AnimatedCollapse>
      </div>
    </section>
  }

  function ReceiptCard({ groupPart, readPreparation, ...props }: ReceiptCardProps) {
    if (groupPart === 'logical-section-heading') return <StageHeading stage={props.node.data.request.stage} t={props.t} />
    if (groupPart === 'logical-section-summary') {
      return <span className="vc-wallpaper-stage-summary" data-wallpaper-stage-summary={props.node.data.request.stage}>
        {wallpaperStagePresentation(props.node.data, props.t).summary}
      </span>
    }
    if (groupPart) return <ImageProcess request={props.node.data.request} sessionId={props.sessionId} groupPart={groupPart} readPreparation={readPreparation} t={props.t} />
    return <ReceiptDetails {...props} />
  }

  function ReceiptDetails({ node, sessionId, t }: Omit<ReceiptCardProps, 'groupPart' | 'readPreparation'>) {
    const specialist = sessionId === node.data.receipt.childSessionId
    const detail = wallpaperStagePresentation(node.data, t)
    const findings = detail.findings
    return <div className="vc-wallpaper-chat-expanded vc-wallpaper-receipt" data-wallpaper-chat={specialist ? 'submission' : 'receipt'}>
      {detail.paragraphs.map(paragraph => <p key={paragraph}>{paragraph}</p>)}
      {findings?.length ? <ul>
        {findings.map(row => <li key={row.id}>{row.id} · {t(findingCopy[row.result])}{row.part && ` · ${row.part}`}</li>)}
      </ul> : null}
    </div>
  }
  function ProcessStatus({ closed, tool, renderLeadingIcon, t }: ProcessStatusProps) {
    const id = tool.args.text('requestId')
    const request = id ? describeWallpaperPreparationRequest(id) : undefined
    const status = closed ? ('kind' in tool && tool.isError ? 'preparationChatExecutionError' : 'preparationChatExecution')
      : tool.name === wallpaperDispatchTool ? 'preparationChatWaitingSpecialist' : 'preparationChatRecordingEvidence'
    return <>
      {renderLeadingIcon(<ui.IconPaperPlaneOutlineRegular size={14} />)}
      <span>{request ? `${t(stages[request.stage])} · ${t(status)}` : t(status)}</span>
    </>
  }
  return { RequestNode, ReceiptCard, ProcessStatus }
}
