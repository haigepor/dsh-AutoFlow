/** Inline image results and the Session gallery share the same task resource. */
import type { PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { ToolCallPhaseProps, ToolCallViewProps } from '@deepseek-ai/dsh-client-ui-tool/client'
import type {} from '@deepseek-ai/dsh-client-resources/client'
import { imageSessionAddress } from './resource.ts'
import { imageEstimate, imageTaskActive, selectImageTask, sessionGallery, type GalleryImage } from './model.ts'
import type {} from './locales.ts'
import type {} from './conversation.ts'

/** Media addresses are constructed by the registration's explicit Session scope. */
export interface ImageCardInjected { mediaUrl(taskId: string, assetId: string, variant: 'preview' | 'view' | 'download', attempt?: number): string }
/** The raw tool row owns preparation and result-read errors. */
export type ImageToolRowProps = ToolCallPhaseProps & Pick<ToolCallViewProps, 'toolName'> & PropsLocale<'codexImages'>
/** One dispatch supplies both the process detail and its directly visible results. */
export type ConversationImageProps = Pick<PropsRuntime<'conversation.chat.node', 'codex-image'>,
  'node' | 'groupPart' | 'sessionId' | 'useResource' | 'inspectCall'> & PropsLocale<'codexImages'> & ImageCardInjected
type MediaProps = Pick<ConversationImageProps, 'mediaUrl' | 't'>
type ReactRuntime = typeof import('react')
type Primitives = Pick<typeof import('@deepseek-ai/dsh-client-ui-primitives/client'),
  'Modal' | 'FileTypeIcon' | 'ImageGenerationSkeleton' | 'IconCloseOutlineRegular' | 'IconInspectOutlineRegular'>

/** Build stable component identities once from the shell's React and Modal instances.
 * @param React Shared framework instance.
 * @param ui Shared disclosure, modal and icon controls.
 * @returns Tool activity and inline result renderers.
 */
export function createImageCard(React: ReactRuntime, ui: Primitives) {
  const { Modal, IconCloseOutlineRegular, IconInspectOutlineRegular, FileTypeIcon, ImageGenerationSkeleton } = ui
  function GeneratedImage({ image, mediaUrl, t, open, relativeWidth }: { image: GalleryImage; open(): void; relativeWidth?: number } & MediaProps) {
    const [ready, setReady] = React.useState(false), [failed, setFailed] = React.useState(false), [attempt, setAttempt] = React.useState(0)
    return <div className="ci-image-item" style={relativeWidth ? { width: `${100 * relativeWidth}%` } : undefined}>
      <button type="button" className="ci-frame ci-result"
        style={{ aspectRatio: `${image.width} / ${image.height}`, width: relativeWidth ? '100%' : Math.min(268, 250 * image.width / image.height) }}
        aria-label={t('openImage')} aria-busy={!ready && !failed} disabled={!ready || failed} onClick={open}>
        {!ready && !failed && <ImageGenerationSkeleton className="ci-dots" />}
        {!failed && <img src={mediaUrl(image.taskId, image.assetId, 'preview', attempt)} alt={image.name || t('image')} loading="lazy" decoding="async" data-ready={ready} onLoad={() => setReady(true)} onError={() => setFailed(true)} />}
        {failed && <span className="ci-media-failure">{t('imageFailed')}</span>}
      </button>
      {failed && <button type="button" className="ci-text-action" onClick={() => { setFailed(false); setReady(false); setAttempt(n => n + 1) }}>{t('retryImage')}</button>}
    </div>
  }
  function ImageSet({ images, current, choose, open, mediaUrl, t }: {
    images: readonly GalleryImage[]; current: GalleryImage; choose(key: string): void; open(): void
  } & MediaProps) {
    const strip = React.useRef<HTMLDivElement>(null)
    const index = images.indexOf(current)
    const sizes = images.map(image => {
      const scale = Math.min(480 / image.width, 360 / image.height)
      return { width: image.width * scale, height: image.height * scale }
    })
    const width = Math.max(...sizes.map(size => size.width))
    const height = Math.max(...sizes.map(size => size.height), 154)
    React.useLayoutEffect(() => {
      const rail = strip.current
      const item = rail?.querySelector<HTMLElement>('[aria-current="true"]')
      if (!rail || !item) return
      const top = item.offsetTop - 4
      const bottom = item.offsetTop + item.offsetHeight + 4
      if (top < rail.scrollTop) rail.scrollTop = top
      else if (bottom > rail.scrollTop + rail.clientHeight) rail.scrollTop = bottom - rail.clientHeight
    }, [index])
    return <div className="ci-image-set" role="group" aria-label={t('turnImages')}
      style={{ maxWidth: width + 80 }}
      onKeyDown={event => {
        const key = event.key
        const delta = key === 'ArrowDown' || key === 'ArrowRight' ? 1 : key === 'ArrowUp' || key === 'ArrowLeft' ? -1 : 0
        if (!delta && key !== 'Home' && key !== 'End') return
        event.preventDefault()
        event.stopPropagation()
        const next = key === 'Home' ? 0 : key === 'End' ? images.length - 1 : (index + delta + images.length) % images.length
        choose(images[next]!.key)
        strip.current?.querySelectorAll('button')[next]?.focus({ preventScroll: true })
      }}>
      <div className="ci-stage" style={{ aspectRatio: `${width} / ${height}` }}>
        <GeneratedImage key={current.key} image={current} mediaUrl={mediaUrl} t={t} open={open}
          relativeWidth={sizes[index]!.width / width} />
      </div>
      <div className="ci-filmstrip" ref={strip}>
        {images.map((image, n) => <button type="button" key={image.key} aria-current={n === index}
          tabIndex={n === index ? 0 : -1} aria-label={t('counter', { index: n + 1, total: images.length })}
          onClick={() => choose(image.key)}>
          <img src={mediaUrl(image.taskId, image.assetId, 'preview')} alt="" loading="lazy"
            style={{ aspectRatio: `${image.width} / ${image.height}`, width: Math.min(56, 78 * image.width / image.height) }} />
        </button>)}
      </div>
    </div>
  }
  function Gallery({ images, selected, select, close, mediaUrl, t }: {
    images: readonly GalleryImage[]; selected: string; select(key: string): void; close(): void
  } & MediaProps) {
    const [loaded, setLoaded] = React.useState(''), [failed, setFailed] = React.useState(''), [attempt, setAttempt] = React.useState(0)
    const index = Math.max(0, images.findIndex(image => image.key === selected)), image = images[index]
    if (!image) return null
    const choose = (direction: number) => { const next = images[(index + direction + images.length) % images.length]; if (next) select(next.key) }
    const ready = loaded === `${image.key}:${attempt}`, error = failed === `${image.key}:${attempt}`
    return <Modal open headless title={t('previewTitle')} onClose={close} className="ci-gallery" onKeyDownCapture={event => {
      if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') { event.preventDefault(); choose(event.key === 'ArrowLeft' ? -1 : 1) }
    }}>
      <header className="ci-gallery-header"><h2>{t('previewTitle')}</h2><span>{t('counter', { index: index + 1, total: images.length })}</span>
        <button type="button" className="ci-icon-button" aria-label={t('close')} onClick={close}><IconCloseOutlineRegular size={18} /></button></header>
      <div className="ci-gallery-body" data-multiple={images.length > 1}>
        <div className="ci-gallery-stage" aria-busy={!ready && !error}>
          {!ready && !error && <span className="ci-gallery-loading" role="status">{t('loadingImage')}</span>}
          {error ? <div role="alert"><p>{t('imageFailed')}</p><button type="button" className="ci-action" onClick={() => setAttempt(n => n + 1)}>{t('retryImage')}</button></div>
            : <img key={`${image.key}:${attempt}`} className="ci-gallery-image" data-ready={ready} src={mediaUrl(image.taskId, image.assetId, 'view', attempt)} alt={image.name || t('image')} onLoad={() => setLoaded(`${image.key}:${attempt}`)} onError={() => setFailed(`${image.key}:${attempt}`)} />}
        </div>
        {images.length > 1 && <aside className="ci-gallery-rail" aria-label={t('sessionImages')}><h3>{t('sessionImages')}</h3><ul>
          {images.map((item, n) => <li key={item.key}><button type="button" className="ci-thumbnail" aria-current={item.key === image.key} aria-label={t('counter', { index: n + 1, total: images.length })} onClick={() => select(item.key)}>
            <img src={mediaUrl(item.taskId, item.assetId, 'preview')} alt={item.name || t('image')} loading="lazy" /></button></li>)}
        </ul></aside>}
      </div>
      <footer className="ci-gallery-footer"><div>{images.length > 1 && <><button type="button" className="ci-action" onClick={() => choose(-1)}>{t('previous')}</button><button type="button" className="ci-action" onClick={() => choose(1)}>{t('next')}</button></>}</div>
        <a className="ci-text-action" href={mediaUrl(image.taskId, image.assetId, 'download')} download={image.name}>{t('download')}</a></footer>
    </Modal>
  }
  function ConversationCard({ node, groupPart, sessionId, useResource, inspectCall, t, mediaUrl }: ConversationImageProps) {
    const { callId, saved, settled, failed, live, completed } = node.data
    const detail = groupPart !== 'process-result'
    const result = groupPart !== 'process-detail'
    const resource = useResource<'codex-images'>(imageSessionAddress(sessionId))
    const view = resource.value?.sessionId === sessionId ? resource.value : undefined
    const task = selectImageTask(view, callId, undefined, saved)
    const [now, setNow] = React.useState(Date.now), [selected, setSelected] = React.useState<string | undefined>()
    const active = task ? imageTaskActive(task) : !settled && live === true
    const progress = detail && live === true && resource.status !== 'failed' && view !== undefined && task !== undefined && active
    const pending = React.useRef<HTMLDivElement>(null)
    React.useEffect(() => {
      if (!progress || !pending.current) return
      let timer: ReturnType<typeof setInterval> | undefined
      const observer = new IntersectionObserver(([entry]) => {
        clearInterval(timer)
        if (!entry?.isIntersecting) return
        setNow(Date.now())
        timer = setInterval(() => setNow(Date.now()), 1000)
      })
      observer.observe(pending.current)
      return () => { observer.disconnect(); clearInterval(timer) }
    }, [progress])
    const [currentKey, setCurrentKey] = React.useState<string>()
    const batch = React.useMemo(() => {
      if (!result) return []
      if (!completed) return task ? [task] : []
      if (completed.calls.keys().next().value !== callId) return []
      const tasks = []
      for (const [id, taskId] of completed.calls) {
        const record = taskId ? completed.tasks.get(taskId) : undefined
        const resolved = selectImageTask(view, id, taskId, record)
        if (resolved) tasks.push(resolved)
      }
      return tasks
    }, [result, completed, callId, task, view])
    const assets = React.useMemo(() => sessionGallery(undefined, undefined, batch), [batch])
    const current = assets.find(image => image.key === currentKey) ?? assets[0]
    const gallery = React.useMemo(() => selected === undefined ? [] : sessionGallery(view, task, batch), [selected, view, task, batch])
    const state = task?.state
    const reconnecting = resource.status === 'failed'
    const partial = batch.some(item => item.assets.length && item.state !== 'succeeded' && !imageTaskActive(item))
    const creditsDisabled = task?.errorCode === 'IMAGE_CREDITS_DISABLED'
    const title = state === 'succeeded' ? t('succeeded') : state === 'outcome-unknown' ? t('unknown')
      : state === 'cancelled' ? t('cancelled') : state === 'failed' || failed ? t('failed') : reconnecting ? t('reconnecting')
        : active && !live ? t('loadingImage') : state === 'queued' ? t('queued') : state === 'sent' ? t('generating')
          : active ? t('preparing') : t('unavailable')
    const percent = progress ? imageEstimate(task, now) : undefined
    if (!detail && !assets.length) return null
    return <article className="ci-tool" data-codex-image-card data-state={state ?? (failed ? 'failed' : settled ? 'result' : 'start')}>
      {detail && <>
        <div className="ci-process-row">
          <FileTypeIcon kind="image" size={14} />
          <span>{state === 'succeeded' ? t('generationRequest') : title}</span>
          {inspectCall && <button type="button" className="ci-inspect" aria-label={t('inspectRequest')} title={t('inspectRequest')} onClick={() => inspectCall(callId)}>
            <IconInspectOutlineRegular size={14} />
          </button>}
        </div>
        {active && !task?.assets.length && <div ref={pending} className="ci-frame ci-pending" aria-busy="true">
          <ImageGenerationSkeleton className="ci-dots" />
          {percent !== undefined && <div className="ci-pill" role="progressbar" aria-label={t('estimated')} aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent}>
            <small>{t('estimated')}</small><span>{percent}%</span>
          </div>}
        </div>}
        {reconnecting && !active && <p className="ci-notice" role="status">{t('reconnecting')}</p>}
        {state === 'outcome-unknown' && <p className="ci-notice">{t('pendingUnknown')}</p>}
        {creditsDisabled && <p className="ci-notice">{t('creditsDisabled')}</p>}
      </>}
      {assets.length > 0 && <div className="ci-image-body">
        {!live && assets.length > 1 && current
          ? <ImageSet images={assets} current={current} choose={setCurrentKey} open={() => setSelected(current.key)} mediaUrl={mediaUrl} t={t} />
          : <div className="ci-images">{assets.map(image => <GeneratedImage key={image.key} image={image} mediaUrl={mediaUrl} t={t} open={() => setSelected(image.key)} />)}</div>}
        {partial && <p className="ci-notice" role="status">{t('partial')}</p>}
      </div>}
      {selected !== undefined && <Gallery images={gallery} selected={selected} select={key => {
        setSelected(key)
        if (assets.some(image => image.key === key)) setCurrentKey(key)
      }} close={() => setSelected(undefined)} mediaUrl={mediaUrl} t={t} />}
    </article>
  }
  function ToolCard(props: ImageToolRowProps) {
    if (props.toolName === 'codex_image_result') return props.phase === 'result' && props.block.isError
      ? <div className="ci-process-row" data-codex-image-query-error><FileTypeIcon kind="image" size={14} /><span>{props.t('unavailable')}</span></div> : null
    // A dispatched generation already has a process row with the real call's inspection action.
    return props.phase === 'preparing'
      ? <div className="ci-process-row"><FileTypeIcon kind="image" size={14} /><span>{props.t('generationRequest')}</span></div> : null
  }
  return { ToolCard, ConversationCard }
}
