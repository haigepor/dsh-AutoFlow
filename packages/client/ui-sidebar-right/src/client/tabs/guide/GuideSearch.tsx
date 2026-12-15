/** Workspace file lookup and explicit HTTP(S) navigation from the Start tab. */
import { useEffect, useState, type ReactNode } from 'react'
import { IconSearchOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
import css from './GuideBody.module.css'

interface Match { path: string; address: string }

/** Search the current session's workspace, returning file paths and their resource addresses. */
export type SearchFiles = (sessionId: SessionId, query: string, signal: AbortSignal) => Promise<readonly Match[]>

type Target = { kind: 'file' } | { kind: 'invalid' } | { kind: 'url'; url: string }

function targetFor(value: string): Target {
  const explicit = /^[a-z][a-z\d+.-]*:\/\//iu.test(value)
  const localHost = /^(?:localhost|\[[\da-f:]+\]|(?:\d+\.){3}\d+|www\.[^/:\s]+)(?:[/:?#]|$)/iu
  const domain = /^[^/:\s]+\.(?:com|org|net|dev|io|ai|app|cn|co|me|xyz|edu|gov|tech|cloud|site|info)(?:[/:?#]|$)/iu
  if (!explicit && !localHost.test(value) && !domain.test(value)) {
    return /^(?:javascript|data|mailto|https?|file):/iu.test(value) ? { kind: 'invalid' } : { kind: 'file' }
  }
  const local = /^(?:localhost|127\.0\.0\.1|\[::1\])(?:[/:?#]|$)/iu.test(value)
  const input = explicit ? value : `${local ? 'http' : 'https'}://${value}`
  if (!URL.canParse(input)) return { kind: 'invalid' }
  const url = new URL(input)
  if (url.username || url.password || (url.protocol !== 'https:' && url.protocol !== 'http:')) return { kind: 'invalid' }
  return { kind: 'url', url: url.href }
}

/**
 * Search files as the user types. Only submitting an address opens a browser.
 * @param props - session lookup, localized copy and navigation in the current pane.
 * @returns the input and matching file buttons.
 */
export function GuideSearch({ sessionId, searchFiles, t, onFile, onUrl }: PropsLocale<'sidebarRight'> & {
  sessionId: SessionId
  searchFiles: SearchFiles
  onFile: (address: string) => void
  onUrl: (url: string) => void
}): ReactNode {
  const [text, setText] = useState('')
  const [result, setResult] = useState<{ query: string; files: readonly Match[] | null }>()
  const query = text.trim()
  const target = targetFor(query)
  const lookup = target.kind === 'file' ? query : ''
  const files = result?.query === lookup ? result.files : undefined

  useEffect(() => {
    if (!lookup) return
    const controller = new AbortController()
    const { signal } = controller
    const timer = window.setTimeout(() => {
      void searchFiles(sessionId, lookup, signal).then(
        (matches) => { if (!signal.aborted) setResult({ query: lookup, files: matches }) },
        () => { if (!signal.aborted) setResult({ query: lookup, files: null }) },
      )
    }, 160)
    return () => {
      window.clearTimeout(timer)
      controller.abort()
    }
  }, [sessionId, lookup, searchFiles])

  return (
    <div>
      <form className={css.search} onSubmit={(event) => {
        event.preventDefault()
        if (target.kind === 'url') onUrl(target.url)
        else if (files?.[0]) onFile(files[0].address)
      }}>
        <IconSearchOutlineRegular size={16} aria-hidden="true" />
        <input type="search" placeholder={t('tab.guide.search')} aria-label={t('tab.guide.search')}
          value={text} autoComplete="off" spellCheck={false}
          onChange={(event) => {
            setText(event.currentTarget.value)
            setResult(undefined)
          }}
          onKeyDown={(event) => {
            if (event.key === 'Escape' && text && !event.nativeEvent.isComposing) {
              event.stopPropagation()
              setText('')
            }
          }}
        />
      </form>
      {target.kind === 'invalid' && <p role="status">{t('tab.guide.invalid')}</p>}
      {lookup && files !== undefined && (
        <div className={css.results}>
          {files === null ? <p role="alert">{t('tab.guide.failed')}</p>
            : files.length === 0 ? <p role="status">{t('tab.guide.empty')}</p>
              : files.map(file => <button type="button" key={file.address} title={file.path}
                onClick={() => { onFile(file.address) }}>{file.path}</button>)}
        </div>
      )}
    </div>
  )
}
