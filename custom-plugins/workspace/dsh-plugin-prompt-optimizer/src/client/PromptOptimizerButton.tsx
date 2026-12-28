/** The composer’s inset corner follows the card, not the window or the scrolling draft. */
import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { Tooltip } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'

/** Localized names used by tooltips and live announcements. */
export interface PromptOptimizerCopy {
  readonly optimize: string
  readonly optimizing: string
  readonly emptyHint: string
  readonly undo: string
  readonly unchanged: string
  readonly restored: string
  readonly cancelled: string
  readonly failed: string
}

/** @returns Composer actions in the active UI language. */
export function resolveCopy(): PromptOptimizerCopy {
  const lang = (typeof document !== 'undefined' ? document.documentElement.lang : '')
    || (typeof navigator !== 'undefined' ? navigator.language : '')
  if (lang.toLowerCase().startsWith('zh')) {
    return {
      optimize: '优化提示词（Alt+Shift+O）',
      optimizing: '正在优化，点击取消',
      emptyHint: '输入内容后可优化提示词',
      undo: '已优化，点击撤销',
      unchanged: '已保留原文',
      restored: '已恢复原文',
      cancelled: '已取消优化',
      failed: '优化失败，点击重试',
    }
  }
  return {
    optimize: 'Optimize prompt (Alt+Shift+O)',
    optimizing: 'Optimizing… Click to cancel',
    emptyHint: 'Type a draft first to optimize your prompt',
    undo: 'Optimized. Click to undo',
    unchanged: 'Original draft kept',
    restored: 'Original draft restored',
    cancelled: 'Optimization cancelled',
    failed: 'Optimization failed. Click to retry',
  }
}

// A 14px button radius plus 4px of clear space. Both shoulders meet the arc tangentially.
function outline(width: number, height: number): string {
  return 'M22 .5 H' + (width - 52)
    + ' c12 0 17.5 5 17.5 15.5 a18.5 18.5 0 0 0 18.5 18.5 c10.5 0 15.5 5.5 15.5 17.5'
    + ' V' + (height - 22)
    + ' a21.5 21.5 0 0 1 -21.5 21.5 H22 a21.5 21.5 0 0 1 -21.5 -21.5 V22 A21.5 21.5 0 0 1 22 .5Z'
}

function CornerOutline() {
  const clip = useId()
  const svg = useRef<SVGSVGElement>(null)
  useLayoutEffect(() => {
    const element = svg.current
    const card = element?.closest<HTMLElement>('[data-composer-card]')
    if (!element || !card) return
    const paths = element.querySelectorAll('path')
    const resize = (width: number, height: number) => {
      const d = outline(width, height)
      element.setAttribute('height', String(height))
      for (const path of paths) path.setAttribute('d', d)
    }
    resize(card.offsetWidth, card.offsetHeight)
    card.style.setProperty('--dsh-po-clip', 'url("#' + clip + '")')
    const observer = new ResizeObserver(([entry]) => {
      const box = entry.borderBoxSize[0]
      resize(box.inlineSize, box.blockSize)
    })
    observer.observe(card, { box: 'border-box' })
    return () => {
      observer.disconnect()
      card.style.removeProperty('--dsh-po-clip')
    }
  }, [clip])
  return (
    <svg ref={svg} className="dsh-po-outline" width="100%" aria-hidden="true">
      <defs><clipPath id={clip}><path /></clipPath></defs>
      <path fill="none" stroke="currentColor" />
    </svg>
  )
}

type Status = 'idle' | 'working' | 'done' | 'restored' | 'error'

function ActionIcon({ status, preview }: { status: Status; preview: boolean }): ReactNode {
  const undo = status === 'restored' || (status === 'done' && preview)
  return (
    <svg className="dsh-po-symbol" width="17" height="17" viewBox="0 0 24 24" fill="none"
      stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" aria-hidden>
      {status === 'working' && (preview
        ? <rect x="7" y="7" width="10" height="10" rx="2" fill="currentColor" stroke="none" />
        : <path className="dsh-po-star" fill="currentColor" stroke="none"
            d="M11 3Q12 12 20 13Q12 14 11 23Q10 14 2 13Q10 12 11 3M19 0Q19.5 4 23 5Q19.5 6 19 10Q18.5 6 15 5Q18.5 4 19 0" />)}
      {undo && <path d="M9 4 3 10l6 6M3 10h10a7 7 0 0 1 7 7v2" />}
      {status === 'done' && !undo && <path className="dsh-po-check" pathLength="1" d="m4 12 5 5L20 6" />}
      {status === 'error' && <path d="M4 5v6h6M4 11a8 8 0 1 1 2 7" />}
      {status === 'idle' && <>
        <path d="m3.5 18.5 12-12 2 2-12 12zM12.5 9.5l2 2" strokeWidth="1.65" />
        <path fill="currentColor" stroke="none"
          d="M7 1Q7.5 5 11 6Q7.5 6.5 7 11Q6.5 6.5 3 6Q6.5 5 7 1M18 12Q18.5 16 22 17Q18.5 17.5 18 22Q17.5 17.5 14 17Q17.5 16 18 12M20 1l.8 2.2L23 4l-2.2.8L20 7l-.8-2.2L17 4l2.2-.8Z" />
      </>}
    </svg>
  )
}

/** Input actions and reactive session state supplied by the overlay slot. */
export type PromptOptimizerButtonProps = PropsRuntime<'conversation.input.overlay'>

interface OptimizeResponse {
  readonly ok?: boolean
  readonly value?: { readonly optimized?: string }
  readonly error?: { readonly message?: string }
}

type Result =
  | { status: 'done'; original: string; optimized: string }
  | { status: 'error'; message: string }

/**
 * @param props Session-scoped composer actions.
 * @returns A cancellable rewrite action; only an untouched result can be undone.
 */
export function PromptOptimizerButton({ sessionId, useInput, inputActions }: PromptOptimizerButtonProps): ReactNode {
  const draft = useInput(state => state.draft)
  const phase = useInput(state => state.phase)
  const [result, setResult] = useState<Result>()
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState<'restored' | 'cancelled' | 'unchanged'>()
  const [preview, setPreview] = useState<Status>()
  const request = useRef<AbortController | null>(null)
  const copy = resolveCopy()
  const empty = draft.trim() === ''
  const disabled = phase !== 'plain' || empty
  const status: Status = busy ? 'working' : result?.status ?? (notice === 'restored' ? 'restored' : 'idle')

  useEffect(() => {
    if (!notice) return
    const timer = window.setTimeout(() => { setNotice(undefined) }, 1100)
    return () => { window.clearTimeout(timer) }
  }, [notice])

  // Editing, sending or leaving the draft invalidates both pending writes and undo.
  useLayoutEffect(() => {
    setBusy(false)
    setPreview(undefined)
    setResult(current => current?.status === 'done' && current.optimized === draft ? current : undefined)
    return () => {
      request.current?.abort()
      request.current = null
    }
  }, [draft, phase, sessionId])

  useLayoutEffect(() => {
    setResult(undefined)
    setNotice(undefined)
  }, [sessionId, phase])

  const optimize = async (): Promise<void> => {
    if (disabled) return
    if (request.current !== null) {
      request.current.abort()
      request.current = null
      setBusy(false)
      setNotice('cancelled')
      return
    }
    const controller = new AbortController()
    request.current = controller
    setBusy(true)
    setResult(undefined)
    setNotice(undefined)
    try {
      const response = await fetch(new URL('prompt-optimizer/api/optimize', document.baseURI).href, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ sessionId, prompt: draft }),
        signal: controller.signal,
      })
      const parsed = await response.json() as OptimizeResponse
      if (controller.signal.aborted) return
      const optimized = parsed.ok === true ? parsed.value?.optimized?.trim() : undefined
      if (!response.ok || !optimized) {
        setResult({ status: 'error', message: parsed.error?.message ?? '' })
        return
      }
      if (optimized === draft.trim()) {
        setNotice('unchanged')
        return
      }
      inputActions.setDraft(optimized)
      setResult({ status: 'done', original: draft, optimized })
    } catch (error) {
      if (!controller.signal.aborted) setResult({ status: 'error', message: error instanceof Error ? error.message : '' })
    } finally {
      if (request.current === controller) {
        request.current = null
        setBusy(false)
      }
    }
  }

  const handleOptimizeRef = useRef(optimize)
  handleOptimizeRef.current = optimize
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (!event.repeat && event.altKey && event.shiftKey && !event.ctrlKey && !event.metaKey && event.key.toLowerCase() === 'o') {
        event.preventDefault()
        void handleOptimizeRef.current()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => { window.removeEventListener('keydown', onKeyDown) }
  }, [])

  const activate = () => {
    setPreview(undefined)
    if (result?.status === 'done' && draft === result.optimized) {
      inputActions.setDraft(result.original)
      setResult(undefined)
      setNotice('restored')
      return
    }
    void optimize()
  }

  const label = busy ? copy.optimizing : result?.status === 'done' ? copy.undo
    : result?.status === 'error' ? [copy.failed, result.message].filter(Boolean).join(' · ')
      : notice !== undefined ? copy[notice] : empty ? copy.emptyHint : copy.optimize

  return (
    <>
      <CornerOutline />
      <Tooltip label={label} side="top" delayMs={250}>
        <button type="button" className="dsh-po-btn" data-state={status} aria-label={label}
          onPointerEnter={() => { setPreview(status) }} onPointerLeave={() => { setPreview(undefined) }}
          aria-keyshortcuts="Alt+Shift+O" disabled={disabled} onClick={activate}>
          <ActionIcon status={status} preview={preview === status} />
        </button>
      </Tooltip>
      <span className={notice === 'unchanged' ? 'dsh-po-notice' : 'dsh-po-live'} role="status">{notice !== undefined ? copy[notice] : status !== 'idle' && label}</span>
    </>
  )
}
