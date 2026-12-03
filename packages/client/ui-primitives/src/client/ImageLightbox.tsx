import type { HTMLAttributes } from 'react'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Button } from './Button.tsx'
import { StateDot } from './StateDot.tsx'
import { IconCloseOutlineRegular, IconChevronLeftOutlineRegular, IconChevronRightOutlineRegular } from './icons/index.tsx'
import { menuPopupSelector } from './useModalLayer.ts'
import css from './ImageLightbox.module.css'

/** Lightbox strings the owner resolves from its own locale namespace. */
export interface ImageLightboxLabels {
  /** Accessible name of the preview dialog. */
  dialog: string
  /** Accessible label of the close control. */
  close: string
}

/** Owner-localized feedback for an image request, including a retry action. */
export interface ImageLightboxLoadingLabels {
  /** Announced while the original image is loading. */
  loading: string
  /** Displayed when the image request fails. */
  error: string
  /** Label of the explicit retry control. */
  retry: string
}

/** Owner-localized gallery position and navigation; missing callbacks disable their direction. */
export interface ImageLightboxNavigation {
  /** Current position within the owner's image sequence. */
  positionLabel: string
  /** Accessible name of the previous-image control. */
  previousLabel: string
  /** Accessible name of the next-image control. */
  nextLabel: string
  /** Select the previous image; omitted at the start of the sequence. */
  onPrevious?: (() => void) | undefined
  /** Select the next image; omitted at the end of the sequence. */
  onNext?: (() => void) | undefined
}

function LightboxImage({ src, alt, labels, loadingImageSrc, onRetry, contextMenuProps }: {
  src: string
  alt: string
  labels: ImageLightboxLoadingLabels | undefined
  loadingImageSrc: string | undefined
  onRetry: () => void
  contextMenuProps: Pick<HTMLAttributes<HTMLElement>, 'onContextMenu' | 'onKeyDown' | 'tabIndex'> | undefined
}) {
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading'), [attempt, setAttempt] = useState(0)
  const image = useRef<HTMLImageElement>(null)
  useEffect(() => { if (image.current?.complete && image.current.naturalWidth > 0) setStatus('ready') }, [attempt])
  return <>
    <img key={attempt} ref={image} className={css.image} src={src} alt={alt} data-state={labels ? status : undefined}
      onLoad={() => { setStatus('ready') }} onError={() => { setStatus('error') }} {...contextMenuProps} />
    {labels && status !== 'ready' && <div className={css.feedback} data-illustrated={status === 'loading' && !!loadingImageSrc}
      role={status === 'error' ? 'alert' : 'status'} aria-live="polite">
      {status === 'loading' && loadingImageSrc && <img className={css.artwork} src={loadingImageSrc} alt="" width={88} height={88} />}
      <span className={css.caption}><StateDot state={status === 'error' ? 'warning' : 'ongoing'} />{status === 'error' ? labels.error : labels.loading}</span>
      {status === 'error' && <Button size="sm" variant="outline" onClick={() => { onRetry(); setStatus('loading'); setAttempt(value => value + 1) }}>{labels.retry}</Button>}
    </div>}
  </>
}

/**
 * Document-level original-image preview opened by clicking a thumbnail.
 * Closes on Escape, backdrop press, or the close control, and restores focus
 * to the opener on unmount. Rendered through a body portal: an opener inside
 * a transformed or filtered ancestor would otherwise trap the fixed backdrop
 * in that ancestor's box instead of covering the viewport.
 *
 * @param props.src - the original image URL.
 * @param props.alt - the image's alt text.
 * @param props.labels - dialog and close-control strings.
 * @param props.loadingLabels - optional localized loading, failure and retry controls; omitted callers retain the plain image presentation.
 * @param props.loadingImageSrc - optional decorative artwork displayed above the loading caption.
 * @param props.navigation - optional gallery controls and arrow-key actions; changes retain the current focus.
 * @param props.contextMenuProps - optional original-image gesture bindings.
 * @param props.onClose - dismiss callback owned by the opener.
 * @returns the modal preview dialog.
 */
export function ImageLightbox({ src, alt, labels, loadingLabels, loadingImageSrc, navigation, onClose, contextMenuProps }: {
  src: string
  alt: string
  labels: ImageLightboxLabels
  loadingLabels?: ImageLightboxLoadingLabels | undefined
  loadingImageSrc?: string | undefined
  navigation?: ImageLightboxNavigation | undefined
  onClose: () => void
  contextMenuProps?: Pick<HTMLAttributes<HTMLElement>, 'onContextMenu' | 'onKeyDown' | 'tabIndex'> | undefined
}) {
  const closeRef = useRef<HTMLButtonElement | null>(null)
  const stageRef = useRef<HTMLDivElement | null>(null)
  const restoreRef = useRef<HTMLElement | null>(null)
  const navigationRef = useRef(navigation)
  useLayoutEffect(() => { navigationRef.current = navigation }, [navigation])

  useEffect(() => {
    restoreRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
    closeRef.current?.focus()
    const onKeyDown = (event: globalThis.KeyboardEvent): void => {
      // A portaled image menu owns Escape and Tab until it returns focus.
      if (event.defaultPrevented || document.activeElement?.closest(menuPopupSelector)) return
      if (event.key === 'Escape') { event.stopPropagation(); onClose() }
      const currentNavigation = navigationRef.current
      if (currentNavigation && !event.altKey && !event.ctrlKey && !event.metaKey && (event.key === 'ArrowLeft' || event.key === 'ArrowRight')) {
        event.preventDefault(); event.stopPropagation()
        if (event.key === 'ArrowLeft') currentNavigation.onPrevious?.()
        else currentNavigation.onNext?.()
      }
      if (event.key === 'Tab') {
        event.preventDefault()
        const controls = Array.from(stageRef.current?.querySelectorAll<HTMLButtonElement>('button:not(:disabled)') ?? [])
        const current = controls.findIndex(control => control === document.activeElement)
        controls[(current + (event.shiftKey ? -1 : 1) + controls.length) % controls.length]?.focus()
      }
    }
    window.addEventListener('keydown', onKeyDown, true)
    return () => {
      window.removeEventListener('keydown', onKeyDown, true)
      restoreRef.current?.focus()
    }
  }, [onClose])

  return createPortal(
    <div
      className={css.backdrop}
      role="dialog"
      aria-modal="true"
      aria-label={labels.dialog}
    >
      <div ref={stageRef} className={css.stage}>
        <div className={css.mask} aria-hidden="true" onMouseDown={onClose} />
        <LightboxImage key={src} src={src} alt={alt} labels={loadingLabels} loadingImageSrc={loadingImageSrc}
          onRetry={() => { closeRef.current?.focus() }} contextMenuProps={contextMenuProps} />
        {navigation && <>
          <Button type="button" className={`${css.navigationControl} ${css.previous}`} aria-label={navigation.previousLabel} disabled={!navigation.onPrevious} onClick={navigation.onPrevious}><IconChevronLeftOutlineRegular size={20} /></Button>
          <Button type="button" className={`${css.navigationControl} ${css.next}`} aria-label={navigation.nextLabel} disabled={!navigation.onNext} onClick={navigation.onNext}><IconChevronRightOutlineRegular size={20} /></Button>
          <span className={css.position} aria-live="polite">{navigation.positionLabel}</span>
        </>}
        <button ref={closeRef} type="button" className={css.close} aria-label={labels.close} onClick={onClose}>
          <IconCloseOutlineRegular size={16} />
        </button>
      </div>
    </div>,
    document.body,
  )
}
