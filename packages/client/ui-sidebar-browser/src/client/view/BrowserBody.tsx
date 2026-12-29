/** Common browser chrome; a presentation adapter attaches the page inside its content container. */
import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import type { CSSProperties, SyntheticEvent, ReactNode } from 'react'
import {
  Button,
  IconChevronLeftOutlineRegular,
  IconChevronRightOutlineRegular,
  IconCloseOutlineRegular,
  IconCopyOutlineRegular,
  IconLinkOutlineRegular,
  IconRefreshOutlineRegular, Tooltip,
  IconRightUpOutlineRegular,
  SHIELD_OUTLINE_PATH,
  ICON_REGULAR_STROKE,
  writeClipboard,
} from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { InjectFace, PropsLocale, PropsRuntime, PropsStore } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { BrowserInjected } from '../browser/BrowserController.ts'
import { formatElementAnnotation } from '../browser/annotate.ts'
import { emptyBrowserFrame } from '../browser/BrowserFrame.ts'
import { currentBrowserTarget } from '../browser/BrowserPersistence.ts'
import type { BrowserStore } from '../browser/store.ts'
import { BrowserAgentOverlay } from './BrowserAgentOverlay.tsx'
import css from './Browser.module.css'

const EMPTY_FRAME = emptyBrowserFrame()

type ViewportPreset = 'fit' | 'tablet' | 'mobile'
type AddressSecurity = 'https' | 'local' | 'http' | 'empty'

const NEXT_VIEWPORT: Record<ViewportPreset, ViewportPreset> = { fit: 'tablet', tablet: 'mobile', mobile: 'fit' }
const QUICK_OPEN_URLS = [
  { label: 'localhost:3000', host: 'http://localhost:3000', url: 'http://localhost:3000', local: true },
  { label: 'localhost:5173', host: 'http://localhost:5173', url: 'http://localhost:5173', local: true },
  { label: 'localhost:8080', host: 'http://localhost:8080', url: 'http://localhost:8080', local: true },
  { label: 'GitHub', host: 'github.com', url: 'https://github.com', local: false },
] as const

function GlobeIcon(): ReactNode {
  return (
    <svg width="20" height="20" viewBox="0 0 20 20" fill="none" aria-hidden>
      <circle cx="10" cy="10" r="7.25" stroke="currentColor" strokeWidth={ICON_REGULAR_STROKE} />
      <path d="M2.75 10H17.25M10 2.75c2.1 2 3.25 4.55 3.25 7.25s-1.15 5.25-3.25 7.25c-2.1-2-3.25-4.55-3.25-7.25S7.9 4.75 10 2.75Z" stroke="currentColor" strokeWidth={ICON_REGULAR_STROKE} />
    </svg>
  )
}

function securityStateOf(url: string | undefined): AddressSecurity {
  if (url === undefined || url === '') return 'empty'
  try {
    const parsed = new URL(url)
    if (parsed.protocol === 'https:') return 'https'
    const host = parsed.hostname.toLowerCase()
    if (host === 'localhost' || host === '127.0.0.1' || host === '[::1]' || host.endsWith('.localhost')) return 'local'
    return 'http'
  } catch {
    return 'empty'
  }
}

function SecurityIcon({ kind }: { readonly kind: Exclude<AddressSecurity, 'empty'> }): ReactNode {
  if (kind === 'https') {
    return (
      <svg width="13" height="13" viewBox="0 0 16 16" fill="none" aria-hidden>
        <rect x="3.5" y="7" width="9" height="6.75" rx="1.5" stroke="currentColor" strokeWidth={ICON_REGULAR_STROKE} />
        <path d="M5.5 7V5.25a2.5 2.5 0 0 1 5 0V7" stroke="currentColor" strokeWidth={ICON_REGULAR_STROKE} strokeLinecap="round" />
      </svg>
    )
  }
  if (kind === 'local') {
    return (
      <svg width="13" height="13" viewBox="0 0 16 16" fill="none" aria-hidden>
        <rect x="2.25" y="3" width="11.5" height="8" rx="1.5" stroke="currentColor" strokeWidth={ICON_REGULAR_STROKE} />
        <path d="M5.25 13.25H10.75M8 11V13.25" stroke="currentColor" strokeWidth={ICON_REGULAR_STROKE} strokeLinecap="round" />
      </svg>
    )
  }
  return (
    <svg width="13" height="13" viewBox="0 0 16 16" fill="none" aria-hidden>
      <circle cx="8" cy="8" r="5.75" stroke="currentColor" strokeWidth={ICON_REGULAR_STROKE} />
      <path d="M8 5.25V8.5M8 10.75H8.01" stroke="currentColor" strokeWidth={ICON_REGULAR_STROKE} strokeLinecap="round" />
    </svg>
  )
}

function AnnotateElementIcon(): ReactNode {
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden>
      <path
        d="M4.25 2.25H6.25M8.5 2.25H10.5M12.25 2.25H12.5C13.19 2.25 13.75 2.81 13.75 3.5V4M13.75 6.25V8M2.25 4.25V3.5C2.25 2.81 2.81 2.25 3.5 2.25M2.25 6.5V8.5M2.25 10.75V11.5C2.25 12.19 2.81 12.75 3.5 12.75H4.75"
        stroke="currentColor"
        strokeWidth={ICON_REGULAR_STROKE}
        strokeLinecap="round"
      />
      <path
        d="M8.5 8.25L13.75 10.35L11.5 11.2L10.65 13.45L8.5 8.25Z"
        stroke="currentColor"
        strokeWidth={ICON_REGULAR_STROKE}
        strokeLinejoin="round"
      />
    </svg>
  )
}

function ViewportIcon({ preset }: { readonly preset: ViewportPreset }): ReactNode {
  if (preset === 'mobile') {
    return (
      <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden>
        <rect x="4.5" y="1.75" width="7" height="12.5" rx="1.5" stroke="currentColor" strokeWidth={ICON_REGULAR_STROKE} />
        <path d="M7.25 11.75H8.75" stroke="currentColor" strokeWidth={ICON_REGULAR_STROKE} strokeLinecap="round" />
      </svg>
    )
  }
  if (preset === 'tablet') {
    return (
      <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden>
        <rect x="2.75" y="2.25" width="10.5" height="11.5" rx="1.5" stroke="currentColor" strokeWidth={ICON_REGULAR_STROKE} />
        <path d="M7.25 11.5H8.75" stroke="currentColor" strokeWidth={ICON_REGULAR_STROKE} strokeLinecap="round" />
      </svg>
    )
  }
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden>
      <rect x="1.75" y="2.5" width="12.5" height="9" rx="1.5" stroke="currentColor" strokeWidth={ICON_REGULAR_STROKE} />
      <path d="M5.5 13.75H10.5M8 11.5V13.75" stroke="currentColor" strokeWidth={ICON_REGULAR_STROKE} strokeLinecap="round" />
    </svg>
  )
}

function SandboxPolicyIcon({ sandboxed }: { readonly sandboxed: boolean }): ReactNode {
  return (
    <svg width="15" height="15" viewBox="0 0 16 16" fill="none" aria-hidden>
      <path d={SHIELD_OUTLINE_PATH} stroke="currentColor" strokeWidth={ICON_REGULAR_STROKE} strokeLinejoin="round" />
      {sandboxed
        ? <path d="M12.1654 5.7552L8.9447 9.41475C8.73044 9.65816 8.53628 9.8804 8.35774 10.0423C8.1713 10.2114 7.94235 10.3717 7.64016 10.4254C7.48207 10.4535 7.32 10.4552 7.16151 10.4294C6.85843 10.3801 6.62728 10.2223 6.43836 10.0559C6.25752 9.89653 6.06037 9.67732 5.84264 9.43705L4.72925 8.20897L5.63557 7.38707L6.74897 8.61594C6.98603 8.87755 7.12974 9.03533 7.24673 9.13839C7.31033 9.19443 7.34485 9.21476 7.35823 9.22122C7.38068 9.22484 7.40352 9.22515 7.42593 9.22122C7.40522 9.22502 7.42893 9.23294 7.53583 9.136C7.65132 9.03126 7.79316 8.87139 8.02643 8.60638L11.2479 4.94763L12.1654 5.7552Z" fill="currentColor" />
        : <path d="M10.6074 4.40278L8.00975 6.99973L10.6074 9.59739L9.59736 10.6074L6.9997 8.00978L4.40274 10.6074L3.3927 9.59739L5.98966 6.99973L3.3927 4.40278L4.40274 3.39273L6.9997 5.98969L9.59736 3.39273L10.6074 4.40278Z" fill="currentColor" transform="translate(1.2 0.8)" />}
    </svg>
  )
}

/** Browser body props assembled by the tab seat. */
export type BrowserBodyProps = PropsRuntime<'sidebar.right.pane.tab'>
  & PropsStore<BrowserStore>
  & PropsLocale<'sidebarBrowser'>
  & InjectFace<BrowserInjected>

function useBrowserDraft(url: string | undefined, revision: number): readonly [string, (value: string) => void] {
  const [edit, setEdit] = useState<{ readonly revision: number; readonly value: string }>()
  return [edit?.revision === revision ? edit.value : url ?? '',
    (value) => { setEdit({ revision, value }) }]
}

/** Render provider-neutral navigation state and optional controls. */
export function BrowserBody(props: BrowserBodyProps): ReactNode {
  const {
    mount, loadUrl, restore, goBack, goForward, reload, setSandbox,
    setAnnotating, clearAnnotation, insertAnnotation, stopAgent, setAgentTakeover,
    useBrowserState, useStore, useTabInfo, t,
  } = props
  const { tab } = useTabInfo()
  useEffect(() => tab.actions.bindCommands({ refresh: () => { reload(tab.id) } }), [tab.actions, tab.id, reload])
  const saved = useStore(state => state.byTab[tab.id])
  const initial = useRef(saved)
  const initialUrl = useRef(tab.navigation.params?.url)
  const viewportId = useId()
  const contentRef = useRef<HTMLDivElement>(null)
  const viewportRef = useRef<HTMLDivElement>(null)
  const noteInputRef = useRef<HTMLInputElement>(null)
  const [mountEpoch, setMountEpoch] = useState(0)
  const [viewportPreset, setViewportPreset] = useState<ViewportPreset>('fit')
  const [annotationNote, setAnnotationNote] = useState('')
  const [copiedNotice, setCopiedNotice] = useState(false)
  const [popoverLayout, setPopoverLayout] = useState<{
    readonly left: number
    readonly top: number
    readonly width: number
    readonly arrowLeft: number
    readonly placement: 'below' | 'above' | 'inside'
  } | null>(null)
  const state = useBrowserState(tab.id)
  const frame = state?.frame ?? EMPTY_FRAME
  const restoreTarget = state === undefined ? currentBrowserTarget(initial.current) : state.restoreTarget
  const target = frame.target ?? restoreTarget
  const [draft, setDraft] = useBrowserDraft(target?.url ?? initialUrl.current, state?.addressRevision ?? 0)
  const annotating = state?.annotating ?? false
  const annotation = state?.annotation
  const annotationError = state?.annotationError

  useLayoutEffect(() => {
    const hide = mount({
      tabId: tab.id, signal: tab.signal, viewportId, applicationOrigin: window.location.origin,
      initial: initial.current, initialUrl: initialUrl.current,
      openTab: (url) => { tab.actions.openTab('browser', { params: { url }, revealIfOpened: false }) },
    })
    setMountEpoch(value => value + 1)
    return hide
  }, [mount, tab.id, tab.signal, tab.actions, viewportId, props.actions])

  const unknown = frame.address === 'unknown'
  const security = securityStateOf(unknown ? undefined : target?.url)
  const externalUrl = unknown ? undefined : target?.url
  const sandboxed = frame.sandboxEnabled
  const failure = state?.addressFailure
  const error = frame.error
  const submit = (event: SyntheticEvent): void => { event.preventDefault(); loadUrl(tab.id, draft) }
  const nextViewport = (): void => {
    setViewportPreset(current => NEXT_VIEWPORT[current])
  }
  const canAnnotate = target !== undefined && restoreTarget === undefined && !frame.loading && error === undefined

  const submitAnnotation = (): void => {
    if (annotation === undefined) return
    const inserted = insertAnnotation(annotation, annotationNote)
    if (!inserted) {
      void writeClipboard(formatElementAnnotation(annotation, annotationNote).text)
      setCopiedNotice(true)
      window.setTimeout(() => { setCopiedNotice(false) }, 1600)
    }
    setAnnotationNote('')
    clearAnnotation(tab.id)
    setAnnotating(tab.id, false)
  }

  useLayoutEffect(() => {
    if (annotation === undefined) {
      setPopoverLayout(null)
      return
    }
    const content = contentRef.current
    const viewport = viewportRef.current
    const contentW = content?.clientWidth ?? 0
    const contentH = content?.clientHeight ?? 0
    if (contentW <= 0 || contentH <= 0) {
      setPopoverLayout({ left: 10, top: 10, width: 320, arrowLeft: 28, placement: 'inside' })
      return
    }
    const vpLeft = viewport?.offsetLeft ?? 0
    const vpTop = viewport?.offsetTop ?? 0
    const vpW = viewport?.clientWidth || contentW
    const vpH = viewport?.clientHeight || contentH
    const scaleX = annotation.viewport.width > 0 ? vpW / annotation.viewport.width : 1
    const scaleY = annotation.viewport.height > 0 ? vpH / annotation.viewport.height : 1
    const elLeft = vpLeft + annotation.rect.x * scaleX
    const elTop = vpTop + annotation.rect.y * scaleY
    const elWidth = Math.max(0, annotation.rect.width * scaleX)
    const elHeight = Math.max(0, annotation.rect.height * scaleY)
    const elBottom = elTop + elHeight
    const elCenterX = elLeft + elWidth / 2
    const margin = 10
    const gap = 10
    const width = Math.min(392, Math.max(264, contentW - margin * 2))
    const estimatedHeight = annotation.text !== null ? 124 : 96
    const left = Math.max(margin, Math.min(elLeft, contentW - width - margin))
    const arrowLeft = Math.max(18, Math.min(elCenterX - left, width - 18))
    if (elBottom + gap + estimatedHeight <= contentH - margin) {
      setPopoverLayout({ left, top: Math.max(margin, elBottom + gap), width, arrowLeft, placement: 'below' })
    } else if (elTop - gap - estimatedHeight >= margin) {
      setPopoverLayout({ left, top: Math.max(margin, elTop - gap - estimatedHeight), width, arrowLeft, placement: 'above' })
    } else {
      const clampedTop = Math.max(margin, Math.min(elBottom + gap, contentH - estimatedHeight - margin))
      setPopoverLayout({ left, top: clampedTop, width, arrowLeft, placement: 'inside' })
    }
  }, [annotation, viewportPreset])

  useEffect(() => {
    if (annotation !== undefined) {
      noteInputRef.current?.focus()
    }
  }, [annotation])

  const restoreTab = useCallback((): void => { restore(tab.id) }, [restore, tab.id])
  const takeOver = useCallback((active: boolean): void => { setAgentTakeover?.(tab.id, active) }, [setAgentTakeover, tab.id])

  return (
    <div className={css.root}>
      <form className={css.toolbar} onSubmit={submit}>
        <div className={css.toolbarGroup}>
          <button type="button" className={css.tool} aria-label={t('back')} title={t('back')} disabled={!frame.canGoBack} onClick={() => { goBack(tab.id) }}><IconChevronLeftOutlineRegular /></button>
          <button type="button" className={css.tool} aria-label={t('forward')} title={t('forward')} disabled={!frame.canGoForward} onClick={() => { goForward(tab.id) }}><IconChevronRightOutlineRegular /></button>
          <Tooltip label={t('reload')} shortcutKeys={tab.refreshShortcut?.keys} side="bottom" delayMs={500}>
            <button type="button" className={css.tool} aria-label={t('reload')} aria-keyshortcuts={tab.refreshShortcut?.aria} disabled={target === undefined || mountEpoch === 0} onClick={() => { reload(tab.id) }}><IconRefreshOutlineRegular /></button>
          </Tooltip>
        </div>
        <div className={css.addressBox}>
          {security !== 'empty' && (
            <Tooltip label={t(`security.${security}`)} side="bottom" delayMs={400}>
              <span
                className={[
                  css.securityIcon,
                  security === 'https' ? css.securityHttps : security === 'local' ? css.securityLocal : css.securityHttp,
                ].join(' ')}
                aria-label={t(`security.${security}`)}
                data-security={security}
              >
                <SecurityIcon kind={security} />
              </span>
            </Tooltip>
          )}
          <input
            className={[css.address, security !== 'empty' ? css.addressWithIcon : '', unknown ? css.addressUnknown : ''].join(' ')}
            value={draft}
            aria-label={t('address.placeholder')}
            placeholder={t('address.placeholder')}
            spellCheck={false}
            onFocus={(event) => { event.currentTarget.select() }}
            onKeyDown={(event) => {
              if (event.key === 'Escape') {
                setDraft(target?.url ?? initialUrl.current ?? '')
                event.currentTarget.blur()
              }
            }}
            onChange={(event) => { setDraft(event.currentTarget.value) }}
          />
          {unknown && <span className={css.addressChanged}>{t('address.changed')}</span>}
          <button type="submit" className={[css.tool, css.addressGo].join(' ')} aria-label={t('go')} title={t('go')}><IconLinkOutlineRegular /></button>
        </div>
        <div className={css.toolbarGroup}>
          {externalUrl !== undefined && (
            <Tooltip label={t('copyUrl')} side="bottom" delayMs={500}>
              <button type="button" className={css.tool} aria-label={t('copyUrl')} onClick={() => { void writeClipboard(externalUrl) }}>
                <IconCopyOutlineRegular size={14} />
              </button>
            </Tooltip>
          )}
          <Tooltip label={t('annotate.toggle')} side="bottom" delayMs={500}>
            <button
              type="button"
              className={[css.tool, annotating ? css.toolActive : ''].join(' ')}
              aria-label={t('annotate.toggle')}
              aria-pressed={annotating}
              disabled={!canAnnotate}
              onClick={() => { setAnnotating(tab.id, !annotating) }}
            >
              <AnnotateElementIcon />
            </button>
          </Tooltip>
          <Tooltip label={t(`viewport.${viewportPreset}`)} side="bottom" delayMs={500}>
            <button
              type="button"
              className={[css.tool, viewportPreset !== 'fit' ? css.toolActive : ''].join(' ')}
              aria-label={t(`viewport.${viewportPreset}`)}
              aria-pressed={viewportPreset !== 'fit'}
              onClick={nextViewport}
            >
              <ViewportIcon preset={viewportPreset} />
            </button>
          </Tooltip>
          <button type="button" className={css.tool} aria-label={t('external')} title={t('external')} disabled={externalUrl === undefined}
            onClick={externalUrl === undefined ? undefined : () => { window.open(externalUrl, '_blank', 'noopener,noreferrer') }}
          ><IconRightUpOutlineRegular size={14} /></button>
          {sandboxed !== undefined && <button
            type="button"
            className={[css.tool, sandboxed ? '' : css.sandboxOff].join(' ')}
            aria-label={t(sandboxed ? 'sandbox.disable' : 'sandbox.enable')}
            title={t(sandboxed ? 'sandbox.disable' : 'sandbox.enable')}
            aria-pressed={!sandboxed}
            onClick={() => { setSandbox(tab.id, !sandboxed) }}
          ><SandboxPolicyIcon sandboxed={sandboxed} /></button>}
        </div>
      </form>
      {sandboxed === false && <div className={css.sandboxWarning} role="status">{t('sandbox.warning')}</div>}
      {annotating && (
        <div className={css.annotateBar} role="status">
          <span className={css.annotateHint}>
            <AnnotateElementIcon />
            <span>{t('annotate.activeHint')}</span>
          </span>
          <button type="button" className={css.annotateDone} onClick={() => { setAnnotating(tab.id, false) }}>
            {t('annotate.done')}
          </button>
        </div>
      )}
      {annotationError !== undefined && (
        <div className={css.sandboxWarning} role="status">
          {t(annotationError === 'cross-origin' ? 'annotate.unavailable.crossOrigin' : 'annotate.unavailable.unsupported')}
        </div>
      )}
      {copiedNotice && <div className={css.annotateBar} role="status">{t('annotate.copied')}</div>}
      {error !== undefined && <div className={css.failure} role="status">{error.code !== undefined && error.description !== undefined
        ? t('load.failed.detail', { code: String(error.code), description: error.description })
        : t('load.failed')}</div>}
      {failure !== undefined && <div className={css.failure} role="alert">{t(`error.${failure}`)}</div>}
      <div ref={contentRef} className={css.content} aria-busy={frame.loading} data-viewport-preset={viewportPreset}>
        <div className={css.viewportStage}>
          <div ref={viewportRef} id={viewportId} className={css.viewport} aria-label={t('type.label')} />
          {frame.loading && frame.agentAction === undefined && target !== undefined && error === undefined && (
            <div className={css.loadingTrack} aria-hidden="true">
              <div className={css.loadingSweep} />
            </div>
          )}
          <BrowserAgentOverlay
            action={frame.agentAction}
            pageLoading={frame.loading}
            onStop={stopAgent}
            onTakeOver={setAgentTakeover === undefined ? undefined : takeOver}
            t={t}
          />
        </div>
        {restoreTarget !== undefined && <section className={css.restore} aria-label={t('restore.previous')}>
          <p className={css.restoreLabel}>{t('restore.previous')}</p>
          <p className={css.restoreTitle}>{restoreTarget.title}</p>
          <p className={css.restoreUrl}>{restoreTarget.url}</p>
          <Button variant="primary" size="sm" disabled={mountEpoch === 0} onClick={restoreTab}>
            {t('restore.action')}
          </Button>
        </section>}
        {restoreTarget === undefined && target === undefined && error === undefined && <div className={css.placeholder}>
          <div className={css.start}>
            {target === undefined && (
              <span className={css.startEmblem} aria-hidden="true">
                <GlobeIcon />
              </span>
            )}
            <p className={css.startTitle}>{t(target === undefined ? 'start' : 'loading')}</p>
            {target === undefined && (
              <div className={css.quickGrid} aria-label={t('quick.title')}>
                {QUICK_OPEN_URLS.map(item => (
                  <button
                    key={item.url}
                    type="button"
                    className={css.quickChip}
                    onClick={() => { loadUrl(tab.id, item.url) }}
                  >
                    <span className={[css.quickDot, item.local ? css.quickDotLocal : css.quickDotWeb].join(' ')} aria-hidden="true" />
                    <span className={css.quickLabel}>{item.label}</span>
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>}
        {annotation !== undefined && (
          <section
            className={css.annotateCard}
            aria-label={t('annotate.toggle')}
            data-placement={popoverLayout?.placement ?? 'inside'}
            style={popoverLayout !== null ? {
              left: `${String(popoverLayout.left)}px`,
              top: `${String(popoverLayout.top)}px`,
              width: `${String(popoverLayout.width)}px`,
              '--annotate-arrow-left': `${String(popoverLayout.arrowLeft)}px`,
            } as CSSProperties : undefined}
          >
            <div className={css.annotateMeta}>
              <code className={css.annotateTag}>
                {annotation.domId ? `<${annotation.tag}#${annotation.domId}>` : `<${annotation.tag}>`}
              </code>
              <span className={css.annotateSelector} title={annotation.selector}>{annotation.selector}</span>
              <span className={css.annotateDims}>{`${String(annotation.rect.width)}×${String(annotation.rect.height)}`}</span>
              <button
                type="button"
                className={css.annotateClose}
                aria-label={t('annotate.cancel')}
                title={t('annotate.cancel')}
                onClick={() => {
                  setAnnotationNote('')
                  clearAnnotation(tab.id)
                }}
              >
                <IconCloseOutlineRegular size={12} />
              </button>
            </div>
            {annotation.text !== null && <p className={css.annotateExcerpt}>{annotation.text}</p>}
            <div className={css.annotateControls}>
              <input
                ref={noteInputRef}
                type="text"
                className={css.annotateInput}
                value={annotationNote}
                placeholder={t('annotate.notePlaceholder')}
                onChange={(event) => { setAnnotationNote(event.currentTarget.value) }}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') {
                    event.preventDefault()
                    submitAnnotation()
                  } else if (event.key === 'Escape') {
                    setAnnotationNote('')
                    clearAnnotation(tab.id)
                  }
                }}
              />
              <button type="button" className={css.annotateSubmit} onClick={submitAnnotation}>
                {t('annotate.insert')}
              </button>
              <Tooltip label={t('annotate.copySelector')} side="top" delayMs={350}>
                <button
                  type="button"
                  className={css.annotateIconBtn}
                  aria-label={t('annotate.copySelector')}
                  onClick={() => {
                    void writeClipboard(annotation.selector)
                    setCopiedNotice(true)
                    window.setTimeout(() => { setCopiedNotice(false) }, 1600)
                  }}
                >
                  <IconCopyOutlineRegular size={13} />
                </button>
              </Tooltip>
            </div>
          </section>
        )}
      </div>
      {unknown && <p className={css.limit}>{t('address.unknown')}</p>}
    </div>
  )
}
