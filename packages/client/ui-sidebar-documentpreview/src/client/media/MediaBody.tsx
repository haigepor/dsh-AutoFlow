/** Complete audio and video bytes rendered with native HTML media controls. */
import { useEffect, useMemo, useState, type ReactNode } from 'react'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
import { pathPartsOf } from '@deepseek-ai/dsh-util-workspace-path'
import type { DocumentPreviewProps } from '../document/contract.ts'
import { LoadingIndicator } from '../LoadingIndicator.tsx'
import { hostFileOf } from '../rpc.ts'
import type {} from './locales.ts'
import css from './MediaBody.module.css'

const MEDIA_TYPES = {
  mp3: { kind: 'audio', mime: 'audio/mpeg' },
  wav: { kind: 'audio', mime: 'audio/wav' },
  ogg: { kind: 'audio', mime: 'audio/ogg' },
  m4a: { kind: 'audio', mime: 'audio/mp4' },
  flac: { kind: 'audio', mime: 'audio/flac' },
  aac: { kind: 'audio', mime: 'audio/aac' },
  mp4: { kind: 'video', mime: 'video/mp4' },
  webm: { kind: 'video', mime: 'video/webm' },
  mov: { kind: 'video', mime: 'video/quicktime' },
  m4v: { kind: 'video', mime: 'video/mp4' },
} as const

type MediaSpec = typeof MEDIA_TYPES[keyof typeof MEDIA_TYPES]

/** Standard document props plus the media renderer's dictionary. */
export type MediaBodyProps = DocumentPreviewProps & PropsLocale<'sidebarMedia'>

type MediaSource =
  | { readonly kind: 'ready'; readonly data: Uint8Array<ArrayBuffer>; readonly spec: MediaSpec; readonly url: string }
  | { readonly kind: 'failed'; readonly data: Uint8Array<ArrayBuffer>; readonly spec: MediaSpec }

/**
 * Resolve a supported media filename to its kind and MIME type.
 * @param path - decoded workspace file path.
 * @returns media descriptor, or undefined for an unregistered suffix.
 */
export function mediaDescriptor(path: string): MediaSpec | undefined {
  const normalized = path.replaceAll('\\', '/')
  const name = normalized.slice(normalized.lastIndexOf('/') + 1).toLowerCase()
  const dot = name.lastIndexOf('.')
  if (dot < 0) return undefined
  const extension = name.slice(dot + 1) as keyof typeof MEDIA_TYPES
  return MEDIA_TYPES[extension]
}

/**
 * Present complete audio or video bytes in a native player with Blob URL teardown.
 * @param props - document bytes, resource identity, and locale.
 * @returns a video or audio player surface.
 */
export function MediaBody(props: MediaBodyProps): ReactNode {
  const { content, resourceAddress, t } = props
  const path = useMemo(() => hostFileOf(resourceAddress).path, [resourceAddress])
  const spec = mediaDescriptor(path)
  const data = content.kind === 'bytes' ? content.data : undefined
  const [source, setSource] = useState<MediaSource>()
  const [playbackError, setPlaybackError] = useState(false)

  useEffect(() => {
    setPlaybackError(false)
    if (data === undefined || spec === undefined) return
    let url: string | undefined
    try {
      const file = new File([data], pathPartsOf(path).name, { type: spec.mime })
      url = URL.createObjectURL(file)
      setSource({ kind: 'ready', data, spec, url })
    } catch {
      setSource({ kind: 'failed', data, spec })
    }
    return () => {
      if (url !== undefined) URL.revokeObjectURL(url)
    }
  }, [data, path, spec])

  if (data === undefined || spec === undefined) {
    return <p className={css.status} role="alert">{t('unsupported')}</p>
  }
  if (source?.data !== data || source.spec !== spec) {
    return <LoadingIndicator label={t('loading')} />
  }
  if (source.kind === 'failed' || playbackError) {
    return <p className={css.status} role="alert">{t('failed')}</p>
  }

  const { name } = pathPartsOf(path)
  const ext = name.includes('.') ? name.slice(name.lastIndexOf('.') + 1).toUpperCase() : spec.kind.toUpperCase()
  return (
    <div className={css.root} data-media-preview={spec.kind}>
      {spec.kind === 'video' ? (
        <video
          key={source.url}
          className={css.video}
          src={source.url}
          controls
          playsInline
          aria-label={t('videoPreview', { name })}
          onError={() => { setPlaybackError(true) }}
        />
      ) : (
        <div className={css.audioCard}>
          <div className={css.audioHeader}>
            <span className={css.fileName} title={name}>{name}</span>
            <span className={css.badge}>{ext}</span>
          </div>
          <audio
            key={source.url}
            className={css.audio}
            src={source.url}
            controls
            aria-label={t('audioPreview', { name })}
            onError={() => { setPlaybackError(true) }}
          />
        </div>
      )}
    </div>
  )
}
