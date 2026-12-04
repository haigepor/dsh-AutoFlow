/** @jsxRuntime classic */
/** @jsx React.createElement */
/** Read-only, task-scoped inspection of recorded native vision requests and provider output. */
import type { PropsRenderFactories } from '@deepseek-ai/dsh-client-ui-slots'
import { sourcingExecutionListSchema, sourcingExecutionReadSchema, type SourcingExecutionDetail, type SourcingExecutionSummary } from '../shared/sourcing-execution.ts'
import type { SourcingRun } from '../shared/sourcing.ts'
import { sharedPreviewLoader, type PreviewLease } from './preview-loader.ts'
import type { FollowSourcingExecution } from './transport.ts'
import { sourcingStageLabels } from './sourcing-policy.tsx'
import type { WorkbenchActions } from './workbench.tsx'
import type { WorkbenchText } from './workbench-locale.ts'

const statusLabels = {
  running: 'sourcingExecutionRunning', complete: 'sourcingExecutionComplete', error: 'sourcingExecutionError', cancelled: 'sourcingExecutionCancelled', interrupted: 'sourcingExecutionInterrupted',
} as const
const statusTones = { running: 'info', complete: 'success', error: 'danger', cancelled: 'neutral', interrupted: 'warning' } as const
/** Locale keys for actual sourcing actions shown in task activity and execution history. */
export const sourcingExecutionOperationLabels = {
  'search-images': 'sourcingOperationSearchImages', 'search-related': 'sourcingOperationSearchRelated', 'download-preview': 'sourcingOperationDownloadPreview', 'download-original': 'sourcingOperationDownloadOriginal', 'load-references': 'sourcingOperationLoadReferences',
} as const
const executionStageLabels = { ...sourcingStageLabels, retrieval: 'sourcingExecutionStageRetrieval', download: 'sourcingExecutionStageDownload', references: 'sourcingExecutionStageReferences' } as const

function executionLabel(request: SourcingExecutionSummary, t: WorkbenchText): string {
  return request.kind === 'operation' && request.operation ? t(sourcingExecutionOperationLabels[request.operation]) : request.label || t(executionStageLabels[request.stage])
}
const tabs = ['reasoning', 'request', 'response'] as const
const tabLabels = { reasoning: 'sourcingExecutionOutput', request: 'sourcingExecutionRequest', response: 'sourcingExecutionResponse' } as const

type Invoke = WorkbenchActions['directCrop']
type Factory = Partial<PropsRenderFactories>
type List = import('zod').infer<typeof sourcingExecutionListSchema>

function objectValue(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : undefined
}

function displayValue(value: unknown): string | undefined {
  if (value === undefined || value === null) return undefined
  return typeof value === 'string' ? value : JSON.stringify(value)
}

function sameSummaries(previous: List | undefined, next: List): List {
  if (!previous) return next
  const old = new Map(previous.requests.map(request => [request.requestId, request]))
  return { ...next, requests: next.requests.map(request => {
    const saved = old.get(request.requestId)
    return saved && JSON.stringify(saved) === JSON.stringify(request) ? saved : request
  }) }
}

/** @param React Shared React runtime. @param ui Shared controls and clipboard writer. @param loadPreview Profile-owned thumbnail leases. @returns The read-only execution dialog. */
export function createSourcingExecution(React: typeof import('react'), ui: typeof import('@deepseek-ai/dsh-client-ui-primitives/client'), loadPreview: typeof sharedPreviewLoader.load = sharedPreviewLoader.load) {
  const { Button, Modal, SegmentedTabs, StateDot, Tag } = ui

  function ExecutionImage({ src }: { src: string }) {
    const [loaded, setLoaded] = React.useState<{ src: string; lease: PreviewLease }>()
    React.useEffect(() => {
      const controller = new AbortController()
      let lease: PreviewLease | undefined
      void loadPreview(src, controller.signal).then(value => {
        if (controller.signal.aborted) { value.release(); return }
        lease = value; setLoaded({ src, lease: value })
      }, error => { /* The execution label stays available without its optional thumbnail. */ })
      return () => { controller.abort(); lease?.release() }
    }, [src])
    return loaded && loaded.src === src ? <img src={loaded.lease.url} alt="" decoding="async" /> : null
  }

  function ExecutionClock({ detail, t }: { detail: SourcingExecutionDetail; t: WorkbenchText }) {
    const running = detail.status === 'running', startedAt = Date.parse(detail.createdAt)
    const elapsed = () => Math.max(0, Math.floor((detail.elapsedMs ?? (Date.parse(detail.completedAt ?? '') || Date.now()) - startedAt) / 1000))
    const [seconds, setSeconds] = React.useState(elapsed)
    React.useEffect(() => {
      setSeconds(elapsed())
      if (!running) return
      const interval = window.setInterval(() => setSeconds(elapsed()), 1000)
      return () => window.clearInterval(interval)
    }, [startedAt, running, detail.elapsedMs, detail.completedAt])
    return <time className="vc-sourcing-execution-clock" role="timer" aria-label={t('sourcingExecutionDuration')} dateTime={`PT${seconds}S`}>{[Math.floor(seconds / 60), seconds % 60].map(value => String(value).padStart(2, '0')).join(':')}</time>
  }

  function ModelOutput({ detail, t, renderFactorySlot }: { detail: SourcingExecutionDetail; t: WorkbenchText } & Factory) {
    const [open, setOpen] = React.useState(true)
    const viewport = React.useRef<HTMLDivElement>(null)
    const following = React.useRef(true)
    const running = detail.status === 'running'
    React.useEffect(() => {
      if (!following.current) return
      const frame = window.requestAnimationFrame(() => {
        const element = viewport.current
        if (element && following.current) element.scrollTop = element.scrollHeight - element.clientHeight
      })
      return () => window.cancelAnimationFrame(frame)
    }, [detail.reasoning, detail.response, open])
    return <div className="vc-sourcing-execution-live" ref={viewport} tabIndex={0} role="region" aria-label={t('sourcingExecutionOutput')} onScroll={event => {
      const element = event.currentTarget
      following.current = element.scrollHeight - element.scrollTop - element.clientHeight <= 12
    }}>
      <ui.DisclosureRow title={t('sourcingExecutionReasoning')} icon={<ui.IconThinkOutlineRegular size={14} />} running={running && !detail.response} open={open && !!detail.reasoning} expandable={!!detail.reasoning} expandOnRowClick keepContentWhenOpen onToggle={() => setOpen(value => !value)} collapsedContent={<ExecutionClock detail={detail} t={t} />}>
        {detail.reasoning && <div className="vc-sourcing-execution-reasoning">{renderFactorySlot ? renderFactorySlot('conversation.chat.reasoning.content', { text: detail.reasoning, running: running && !detail.response }) : <pre aria-label={t('sourcingExecutionReasoning')}>{detail.reasoning}</pre>}</div>}
      </ui.DisclosureRow>
      {detail.response && <div className="vc-sourcing-execution-assistant">{renderFactorySlot ? renderFactorySlot('conversation.chat.assistant.content', { text: detail.response, streaming: running, interrupted: detail.status === 'cancelled' || detail.status === 'interrupted' }) : <pre>{detail.response}</pre>}</div>}
      {!detail.reasoning && !detail.response && <p className="vc-sourcing-muted" role={running ? 'status' : undefined}>{t(running ? 'sourcingExecutionWaiting' : detail.historical && !detail.outputRecorded ? 'sourcingExecutionHistoricalMissing' : 'sourcingExecutionNoReasoning')}</p>}
    </div>
  }

  function RecordedText({ text, label, t }: { text: string; label: string; t: WorkbenchText }) {
    const [feedback, setFeedback] = React.useState<{ text: string; state: 'copied' | 'failed' }>()
    const lifetime = React.useRef(0)
    React.useEffect(() => () => { lifetime.current += 1 }, [])
    async function copy() {
      const epoch = lifetime.current
      const copied = await ui.writeClipboard(text)
      if (lifetime.current === epoch) setFeedback({ text, state: copied ? 'copied' : 'failed' })
    }
    return <section className="vc-sourcing-execution-record" aria-label={label}>
      <div className="vc-sourcing-execution-record-head"><h4>{label}</h4><Button size="sm" variant="ghost" onClick={() => { void copy() }}>{t('sourcingExecutionCopy')}</Button></div>
      {feedback?.text === text && <small role="status">{t(feedback.state === 'copied' ? 'sourcingExecutionCopied' : 'sourcingExecutionCopyFailed')}</small>}
      <pre><code>{text}</code></pre>
    </section>
  }

  const RequestRow = React.memo(function RequestRow({ request, image, selected, t, onSelect }: { request: SourcingExecutionSummary; image: string | undefined; selected: boolean; t: WorkbenchText; onSelect(id: SourcingExecutionSummary['requestId']): void }) {
    return <li><button type="button" className="vc-sourcing-execution-request" aria-pressed={selected} onClick={() => onSelect(request.requestId)}>
      {image && <ExecutionImage src={image} />}
        <span className="vc-sourcing-execution-request-main"><span className="vc-sourcing-execution-request-label">{executionLabel(request, t)}</span>
          <span className="vc-sourcing-execution-request-meta"><span>{request.kind === 'operation' ? request.label || t(executionStageLabels[request.stage]) : t(executionStageLabels[request.stage])}</span>{request.kind !== 'operation' && <span>{t('sourcingExecutionAttempt').replace('{count}', String(request.attempt))}</span>}</span>
        <span className="vc-sourcing-execution-request-meta"><Tag tone={statusTones[request.status]}>{t(statusLabels[request.status])}</Tag><time dateTime={request.createdAt}>{new Date(request.createdAt).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}</time></span>
      </span>
    </button></li>
  })

  function RequestDetail({ runId, requestId, kind, pollIntervalMs, invoke, follow, t, renderFactorySlot }: { runId: SourcingRun['id']; requestId: SourcingExecutionSummary['requestId']; kind: SourcingExecutionSummary['kind']; pollIntervalMs: number; invoke: Invoke; follow: FollowSourcingExecution | undefined; t: WorkbenchText } & Factory) {
    const [detail, setDetail] = React.useState<SourcingExecutionDetail>()
    const [error, setError] = React.useState(false)
    const [revision, setRevision] = React.useState(0)
    const [tab, setTab] = React.useState<typeof tabs[number]>(kind === 'operation' ? 'request' : 'reasoning')
    const tabsId = React.useId()
    React.useEffect(() => {
      const controller = new AbortController()
      let timer: ReturnType<typeof setTimeout> | undefined
      const read = async () => {
        try {
          const result = sourcingExecutionReadSchema.parse(await invoke('sourcing-execution-read', { id: runId, requestId }, controller.signal))
          if (controller.signal.aborted) return
          if (result.detail.runId !== runId || result.detail.requestId !== requestId) throw new Error('Execution request owner mismatch')
          setDetail(result.detail)
          setError(false)
          if (!follow && result.detail.status === 'running') timer = setTimeout(() => { void read() }, pollIntervalMs)
        } catch (failure) {
          if (!controller.signal.aborted) setError(true)
        }
      }
      if (follow) {
        let settled = false
        void follow({ id: runId, requestId }, next => {
          if (controller.signal.aborted) return
          if (next.runId !== runId || next.requestId !== requestId) { controller.abort(); setError(true); return }
          settled = next.status !== 'running'
          setDetail(next); setError(false)
        }, controller.signal).then(() => { if (!controller.signal.aborted && !settled) setError(true) }, failure => { if (!controller.signal.aborted) setError(true) })
      } else void read()
      return () => { controller.abort(); if (timer !== undefined) clearTimeout(timer) }
    }, [invoke, follow, runId, requestId, pollIntervalMs, revision])

    const metadata = objectValue(detail?.metadata)
    const model = displayValue(metadata?.model), provider = displayValue(metadata?.provider)
    const timing = objectValue(metadata?.timing)
    const elapsed = detail?.elapsedMs ?? (typeof timing?.elapsedMs === 'number' ? timing.elapsedMs : typeof metadata?.durationMs === 'number' ? metadata.durationMs : undefined)
    const usage = displayValue(metadata?.usage), finish = displayValue(metadata?.finish ?? metadata?.finishReason)
    const tabItem = (value: typeof tabs[number]) => ({ value, id: `${tabsId}-${value}`, panelId: `${tabsId}-panel`, label: t(tabLabels[value]) })
    return <section className="vc-sourcing-execution-detail" aria-label={t('sourcingExecutionRequestDetails')}>
      {error && <div className="vc-notice vc-sourcing-row" role="alert">{t('sourcingExecutionReadError')}<Button size="sm" onClick={() => setRevision(value => value + 1)}>{t('retry')}</Button></div>}
      {!detail ? !error && <div className="vc-empty" role="status" aria-label={t('workbenchLoading')}><StateDot state="ongoing" /></div> : <React.Fragment>
        <header className="vc-sourcing-execution-detail-head"><h3>{executionLabel(detail, t)}</h3><Tag tone={statusTones[detail.status]}>{t(statusLabels[detail.status])}</Tag></header>
        <dl className="vc-sourcing-execution-metadata">
          {provider && <div><dt>{t('sourcingExecutionProvider')}</dt><dd>{provider}</dd></div>}
          {model && <div><dt>{t('sourcingExecutionModel')}</dt><dd>{model}</dd></div>}
          {elapsed !== undefined && <div><dt>{t('sourcingExecutionDuration')}</dt><dd>{t('sourcingExecutionSeconds').replace('{seconds}', (elapsed / 1000).toLocaleString(undefined, { maximumFractionDigits: 2 }))}</dd></div>}
          {usage && <div><dt>{t('sourcingExecutionUsage')}</dt><dd>{usage}</dd></div>}
          {finish && <div><dt>{t('sourcingExecutionFinish')}</dt><dd>{finish}</dd></div>}
        </dl>
        {detail.historical && !detail.outputRecorded && detail.status !== 'running' && <p className="vc-notice" role="status">{t('sourcingExecutionHistoricalMissing')}</p>}
        {detail.truncated && <p className="vc-notice" role="status">{t('sourcingExecutionTruncated')}</p>}
        {detail.issue && <p className="vc-notice" role="alert">{detail.issue}</p>}
        <SegmentedTabs className="vc-sourcing-execution-tabs" variant="underline" size="sm" label={t('sourcingExecutionTabs')} value={tab} onChange={setTab} items={detail.kind === 'operation' ? [tabItem('request'), tabItem('response')] : [tabItem('reasoning'), tabItem('request'), tabItem('response')]} />
        <div id={`${tabsId}-panel`} className="vc-sourcing-execution-output" role="tabpanel" aria-labelledby={`${tabsId}-${tab}`}>
          {tab === 'reasoning' && <ModelOutput detail={detail} t={t} {...(renderFactorySlot ? { renderFactorySlot } : {})} />}
          {tab === 'request' && <React.Fragment>
            {detail.request === undefined && <p className="vc-sourcing-muted">{t('sourcingExecutionDescriptorHint')}</p>}
            <RecordedText text={JSON.stringify(detail.request === undefined ? detail.descriptor : detail.request, null, 2)} label={t(detail.kind === 'operation' ? 'sourcingExecutionOperationInput' : detail.request === undefined ? 'sourcingExecutionDescriptor' : 'sourcingExecutionNativeRequest')} t={t} />
          </React.Fragment>}
          {tab === 'response' && (detail.kind === 'operation' ? detail.result !== undefined ? <RecordedText text={JSON.stringify(detail.result, null, 2)} label={t('sourcingExecutionOperationResult')} t={t} /> : <p className="vc-sourcing-muted">{t(statusLabels[detail.status])}</p> : <React.Fragment>
            {detail.response ? <RecordedText text={detail.response} label={t('sourcingExecutionRawResponse')} t={t} /> : <p className="vc-sourcing-muted">{t(detail.status === 'running' ? 'sourcingExecutionWaiting' : detail.historical && !detail.outputRecorded ? 'sourcingExecutionHistoricalMissing' : 'sourcingExecutionEmptyResponse')}</p>}
            {detail.result !== undefined && <RecordedText text={JSON.stringify(detail.result, null, 2)} label={t('sourcingExecutionParsedResult')} t={t} />}
          </React.Fragment>)}
        </div>
      </React.Fragment>}
    </section>
  }

  return function SourcingExecutionModal({ run, invoke, follow, t, onClose, renderFactorySlot }: { run: SourcingRun; invoke: Invoke; follow?: FollowSourcingExecution | undefined; t: WorkbenchText; onClose(): void } & Factory) {
    const [list, setList] = React.useState<List>()
    const [loading, setLoading] = React.useState(true)
    const [error, setError] = React.useState(false)
    const [pages, setPages] = React.useState(1)
    const [revision, setRevision] = React.useState(0)
    const [selectedId, setSelectedId] = React.useState<SourcingExecutionSummary['requestId']>()
    const selected = selectedId && list?.requests.some(request => request.requestId === selectedId) ? selectedId : list?.requests.find(request => request.kind === 'model' && request.status === 'running')?.requestId ?? list?.requests[0]?.requestId
    React.useEffect(() => {
      const controller = new AbortController()
      let timer: ReturnType<typeof setTimeout> | undefined
      const read = async () => {
        try {
          let cursor: string | null = null, next: List | undefined
          const requests: SourcingExecutionSummary[] = [], seen = new Set<string>()
          for (let page = 0; page < pages; page += 1) {
            next = sourcingExecutionListSchema.parse(await invoke('sourcing-execution-list', { id: run.id, ...(cursor === null ? {} : { cursor }) }, controller.signal))
            if (controller.signal.aborted) return
            for (const request of next.requests) {
              if (request.runId !== run.id) throw new Error('Execution request owner mismatch')
              if (!seen.has(request.requestId)) { seen.add(request.requestId); requests.push(request) }
            }
            cursor = next.nextCursor
            if (cursor === null) break
          }
          if (!next || controller.signal.aborted) return
          const result = { ...next, requests, nextCursor: cursor }
          setList(previous => sameSummaries(previous, result)); setLoading(false); setError(false)
          if (run.status === 'running' || requests.some(request => request.status === 'running')) timer = setTimeout(() => { void read() }, result.pollIntervalMs)
        } catch (failure) {
          if (!controller.signal.aborted) { setError(true); setLoading(false) }
        }
      }
      void read()
      return () => { controller.abort(); if (timer !== undefined) clearTimeout(timer) }
    }, [invoke, run.id, run.status, pages, revision])
    const select = React.useCallback((id: SourcingExecutionSummary['requestId']) => setSelectedId(id), [])
    return <Modal open className="vc-sourcing-execution-modal" contentClassName="vc-sourcing-execution-content" title={t('sourcingExecutionTitle')} closeLabel={t('close')} onClose={onClose} footer={<div className="vc-sourcing-execution-footer"><span>{t('sourcingExecutionReadOnly')}</span><Button variant="outline" onClick={onClose}>{t('close')}</Button></div>}>
      <div className="vc-sourcing-execution-layout">
        <section className="vc-sourcing-execution-list" aria-label={t('sourcingExecutionRequests')}>
          <p className="vc-sourcing-execution-task">{run.query}</p>
          {error && <div className="vc-notice vc-sourcing-row" role="alert">{t('sourcingExecutionLoadError')}<Button size="sm" onClick={() => { setLoading(true); setRevision(value => value + 1) }}>{t('retry')}</Button></div>}
          {list?.requests.length ? <ul>{list.requests.map(request => {
            const candidate = run.candidates.find(item => item.id === request.candidateId)
            const image = candidate?.preview ?? (request.imageVersionId ? `/api/visual-curator/resource?imageVersionId=${encodeURIComponent(request.imageVersionId)}&preview=thumbnail` : undefined)
            return <RequestRow key={request.requestId} request={request} image={image} selected={request.requestId === selected} t={t} onSelect={select} />
          })}</ul> : !error && <div className="vc-empty" role={loading ? 'status' : undefined} aria-label={loading ? t('workbenchLoading') : undefined}>{loading ? <StateDot state="ongoing" /> : <p>{t('sourcingExecutionEmpty')}</p>}</div>}
          {list?.nextCursor && <Button variant="outline" size="sm" disabled={loading} onClick={() => { setLoading(true); setPages(value => value + 1) }}>{t('sourcingExecutionLoadMore')}</Button>}
        </section>
        {selected && list ? <RequestDetail key={`${run.id}:${selected}`} runId={run.id} requestId={selected} kind={list.requests.find(request => request.requestId === selected)?.kind ?? 'model'} pollIntervalMs={list.pollIntervalMs} invoke={invoke} follow={follow} t={t} {...(renderFactorySlot ? { renderFactorySlot } : {})} /> : <div className="vc-sourcing-execution-empty"><p>{t('sourcingExecutionSelectRequest')}</p></div>}
      </div>
    </Modal>
  }
}
