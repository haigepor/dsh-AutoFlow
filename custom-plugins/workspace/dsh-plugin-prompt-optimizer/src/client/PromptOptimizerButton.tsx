/** Composer toolbar button for one-click prompt optimization with instant undo. */
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Tooltip } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'

export interface PromptOptimizerCopy {
  readonly optimize: string
  readonly optimizing: string
  readonly emptyHint: string
  readonly undo: string
  readonly failed: string
}

export function resolveCopy(): PromptOptimizerCopy {
  const lang = (typeof document !== 'undefined' ? document.documentElement.lang : '')
    || (typeof navigator !== 'undefined' ? navigator.language : '')
  if (lang.toLowerCase().startsWith('zh')) {
    return {
      optimize: '优化提示词（Alt+Shift+O）',
      optimizing: '正在优化提示词…（点击取消）',
      emptyHint: '先输入提示词内容，再点击一键优化',
      undo: '撤销优化',
      failed: '提示词优化失败',
    }
  }
  return {
    optimize: 'Optimize prompt (Alt+Shift+O)',
    optimizing: 'Optimizing prompt… (click to cancel)',
    emptyHint: 'Type a draft first to optimize your prompt',
    undo: 'Undo',
    failed: 'Prompt optimization failed',
  }
}

function WandIcon({ spinning }: { readonly spinning: boolean }): ReactNode {
  if (spinning) {
    return (
      <svg className="dsh-po-spin" width="15" height="15" viewBox="0 0 16 16" fill="none" aria-hidden>
        <circle cx="8" cy="8" r="5.5" stroke="currentColor" strokeWidth="1.5" strokeOpacity="0.28" />
        <path d="M13.5 8A5.5 5.5 0 0 0 8 2.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
      </svg>
    )
  }
  return (
    <svg width="15" height="15" viewBox="0 0 16 16" fill="none" aria-hidden>
      <path d="M3 13L11.5 4.5" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
      <path d="M9.5 3.5L12.5 6.5" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
      <path d="M5 2.25L5.55 3.7L7 4.25L5.55 4.8L5 6.25L4.45 4.8L3 4.25L4.45 3.7L5 2.25Z" fill="currentColor" />
      <path d="M12 9.5L12.4 10.6L13.5 11L12.4 11.4L12 12.5L11.6 11.4L10.5 11L11.6 10.6L12 9.5Z" fill="currentColor" />
    </svg>
  )
}

export type PromptOptimizerButtonProps = PropsRuntime<'conversation.input.right'>

interface OptimizeResponse {
  readonly ok?: boolean
  readonly value?: { readonly optimized?: string }
  readonly error?: { readonly message?: string }
}

/**
 * Compact icon button rendered in `conversation.input.right` immediately left of the model selector.
 * @param props - session-scoped input hooks and actions from the composer slot.
 * @returns button and optional Undo pill.
 */
export function PromptOptimizerButton(props: PromptOptimizerButtonProps): ReactNode {
  const { sessionId, useInput, inputActions } = props
  const draft = useInput(state => state.draft)
  const phase = useInput(state => state.phase)
  const [busy, setBusy] = useState(false)
  const [previousDraft, setPreviousDraft] = useState<string | null>(null)
  const [lastOptimized, setLastOptimized] = useState<string | null>(null)
  const [errorText, setErrorText] = useState<string | null>(null)
  const abortRef = useRef<AbortController | null>(null)
  const copy = resolveCopy()

  useEffect(() => () => { abortRef.current?.abort() }, [])

  // Reset undo/error state and cancel any in-flight request when switching sessions.
  useEffect(() => {
    abortRef.current?.abort()
    abortRef.current = null
    setBusy(false)
    setPreviousDraft(null)
    setLastOptimized(null)
    setErrorText(null)
  }, [sessionId])

  useEffect(() => {
    if (lastOptimized !== null && draft !== lastOptimized) {
      setPreviousDraft(null)
      setLastOptimized(null)
    }
  }, [draft, lastOptimized])

  const trimmed = draft.trim()
  const locked = phase !== 'plain'
  const disabled = !busy && (locked || trimmed === '')

  const handleOptimize = async (): Promise<void> => {
    if (busy) {
      abortRef.current?.abort()
      abortRef.current = null
      setBusy(false)
      return
    }
    if (locked || trimmed === '') return
    abortRef.current?.abort()
    const controller = new AbortController()
    abortRef.current = controller
    const original = draft
    setBusy(true)
    setErrorText(null)
    try {
      const response = await fetch(new URL('prompt-optimizer/api/optimize', document.baseURI).href, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ sessionId, prompt: original }),
        signal: controller.signal,
      })
      const parsed = await response.json().catch(() => null) as OptimizeResponse | null
      const optimized = parsed?.ok === true ? parsed.value?.optimized?.trim() : undefined
      if (!response.ok || optimized === undefined || optimized === '') {
        setErrorText(parsed?.error?.message ?? copy.failed)
        return
      }
      setPreviousDraft(original)
      setLastOptimized(optimized)
      inputActions.setDraft(optimized)
    } catch (error) {
      if ((error as { name?: string }).name === 'AbortError') return
      setErrorText(error instanceof Error ? error.message : copy.failed)
    } finally {
      if (abortRef.current === controller) {
        abortRef.current = null
        setBusy(false)
      }
    }
  }

  const handleOptimizeRef = useRef(handleOptimize)
  handleOptimizeRef.current = handleOptimize

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.altKey && event.shiftKey && !event.ctrlKey && !event.metaKey && event.key.toLowerCase() === 'o') {
        event.preventDefault()
        void handleOptimizeRef.current()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => { window.removeEventListener('keydown', onKeyDown) }
  }, [])

  const handleUndo = (): void => {
    if (previousDraft === null) return
    const restore = previousDraft
    setPreviousDraft(null)
    setLastOptimized(null)
    inputActions.setDraft(restore)
  }

  const tooltipLabel = busy
    ? copy.optimizing
    : errorText !== null
      ? `${copy.failed}: ${errorText}`
      : trimmed === ''
        ? copy.emptyHint
        : copy.optimize

  return (
    <span className="dsh-po-group">
      {previousDraft !== null && !busy && (
        <button type="button" className="dsh-po-undo" onClick={handleUndo}>
          {copy.undo}
        </button>
      )}
      <Tooltip label={tooltipLabel} side="top" delayMs={350}>
        <button
          type="button"
          className={`dsh-po-btn${busy ? ' dsh-po-btn--busy' : ''}`}
          aria-label={copy.optimize}
          disabled={disabled}
          onClick={() => { void handleOptimize() }}
        >
          <WandIcon spinning={busy} />
        </button>
      </Tooltip>
    </span>
  )
}
