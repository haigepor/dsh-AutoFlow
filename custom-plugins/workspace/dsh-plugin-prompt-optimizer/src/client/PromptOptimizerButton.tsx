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

// The 18px arc shares the button's center (width - 24, 20). Short tangents
// separate it from the two equal shoulders so the curve doesn't pinch.
const corner = ' c10 0 15.5 5.5 15.5 15.5 v4 a18 18 0 0 0 18 18 h8 c10 0 15.5 5.5 15.5 15.5'
const cornerWidth = 57.5

function outline(width: number, height: number): string {
  return 'M22 .5 H' + (width - cornerWidth) + corner
    + ' V' + (height - 22)
    + ' a21.5 21.5 0 0 1 -21.5 21.5 H22 a21.5 21.5 0 0 1 -21.5 -21.5 V22 A21.5 21.5 0 0 1 22 .5Z'
}

// Only a bar touching the input continues behind the disc.
function adjoiningBar(card: DOMRect, seat: Element): DOMRect | undefined {
  for (const bar of seat.querySelectorAll('[data-composer-context], [data-hero-workspace-row]')) {
    const bounds = bar.getBoundingClientRect()
    if (bounds.height === 0 || bounds.bottom < card.top || bounds.top >= card.top) continue
    return bounds
  }
}

function CornerOutline() {
  const clip = useId()
  const svg = useRef<SVGSVGElement>(null)
  const backing = useRef<SVGPathElement>(null)
  useLayoutEffect(() => {
    const element = svg.current
    const card = element?.closest<HTMLElement>('[data-composer-card]')
    const fill = backing.current
    if (!element || !card || !fill) return
    const seat = card.closest('[data-composer-seat]')
    const paths = element.querySelectorAll('clipPath path, path[stroke]')
    const resize = () => {
      const bounds = card.getBoundingClientRect()
      const d = outline(bounds.width, bounds.height)
      const bar = seat && adjoiningBar(bounds, seat)
      element.setAttribute('height', String(bounds.height))
      if (bar) {
        // Overlap the bar by one pixel to avoid a seam at fractional zoom.
        fill.setAttribute('d', 'M' + (bounds.width - cornerWidth) + ' .5' + corner + ' V-1 H' + (bounds.width - cornerWidth) + 'Z')
        fill.style.setProperty('--dsh-po-bar-inset', (bounds.right - bar.right) + 'px')
      } else {
        fill.removeAttribute('d')
      }
      for (const path of paths) path.setAttribute('d', d)
    }
    resize()
    card.style.setProperty('--dsh-po-clip', 'url("#' + clip + '")')
    const observer = new ResizeObserver(resize)
    observer.observe(card, { box: 'border-box' })
    if (seat) observer.observe(seat)
    const context = seat?.querySelector('[data-composer-context]')
    if (context) observer.observe(context)
    return () => {
      observer.disconnect()
      card.style.removeProperty('--dsh-po-clip')
    }
  }, [clip])
  return (
    <svg ref={svg} className="dsh-po-outline" width="100%" aria-hidden="true">
      <defs><clipPath id={clip}><path /></clipPath></defs>
      <path ref={backing} className="dsh-po-backing" />
      <path fill="none" stroke="currentColor" />
    </svg>
  )
}

type Status = 'idle' | 'working' | 'done' | 'restored' | 'error'

function ActionIcon({ status, undo }: { status: Status; undo: boolean }): ReactNode {
  return (
    <svg className="dsh-po-symbol" width="24" height="24" viewBox="0 0 24 24" fill="none"
      stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.7" aria-hidden>
      {status === 'working' && <>
        <circle cx="12" cy="12" r="10" strokeWidth="1.5" opacity=".16" />
        <circle className="dsh-po-ring" cx="12" cy="12" r="10" strokeWidth="1.5" pathLength="100" strokeDasharray="27 23" />
        <rect x="9" y="9" width="6" height="6" rx="1.2" fill="currentColor" stroke="none" />
      </>}
      {undo && <path className="dsh-po-undo" d="M9 6 5.5 9.5 9 13M6 9.5h8a4 4 0 0 1 0 8h-2" />}
      {status === 'done' && !undo && <path className="dsh-po-check" pathLength="1" d="m6.5 12.5 3.5 3.4 7.5-8" strokeWidth="2.1" />}
      {status === 'error' && <path d="M5.5 6v4h4M6 10a6 6 0 1 1 1 6" />}
      {status === 'idle' && <>
        <path d="m6.2 17.8 8.3-8.3" strokeWidth="2.4" />
        <path fill="currentColor" stroke="none"
          d="M16.8 3.3Q17.2 6.4 20.3 6.8Q17.2 7.2 16.8 10.3Q16.4 7.2 13.3 6.8Q16.4 6.4 16.8 3.3M8 5Q8.3 7.2 10.5 7.5Q8.3 7.8 8 10Q7.7 7.8 5.5 7.5Q7.7 7.2 8 5M16.5 13Q16.8 15.2 19 15.5Q16.8 15.8 16.5 18Q16.2 15.8 14 15.5Q16.2 15.2 16.5 13" />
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
 * @returns A cancellable rewrite action with its hint outside the transcript scrollport. Only an untouched result can be undone.
 */
export function PromptOptimizerButton({ sessionId, useInput, inputActions }: PromptOptimizerButtonProps): ReactNode {
  const draft = useInput(state => state.draft)
  const phase = useInput(state => state.phase)
  const [result, setResult] = useState<Result>()
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState<'restored' | 'cancelled' | 'unchanged'>()
  const [previewUndo, setPreviewUndo] = useState(false)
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
    setPreviewUndo(false)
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
    setPreviewUndo(false)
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
      <Tooltip label={label} side="top" delayMs={250} portal>
        <button type="button" className="dsh-po-btn" data-state={status} aria-label={label}
          onPointerEnter={() => { setPreviewUndo(status === 'done') }} onPointerLeave={() => { setPreviewUndo(false) }}
          aria-keyshortcuts="Alt+Shift+O" disabled={disabled} onClick={activate}>
          <ActionIcon status={status} undo={status === 'restored' || (status === 'done' && previewUndo)} />
        </button>
      </Tooltip>
      <span className={notice === 'unchanged' ? 'dsh-po-notice' : 'dsh-po-live'} role="status">{notice !== undefined ? copy[notice] : status !== 'idle' && label}</span>
    </>
  )
}
