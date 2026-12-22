/** Running Turn clock isolated from the transcript's render cycle. */
import { memo, useEffect, useState } from 'react'
import { TextShimmer } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { RequestTiming } from '@deepseek-ai/dsh-session-stats/client'
import type { ChatViewSlotProps } from '../contract/slots.ts'
import { formatRunDuration, LIVE_RUN_CLOCK_INTERVAL_MS } from './message-chrome.ts'
import { RunningWhaleTail } from './RunningWhaleTail.tsx'
import a11yCss from './accessibility.module.css'
import css from './ChatView.module.css'

interface RunningStatusProps {
  readonly startTime: number | undefined
  /** Freeze the shown duration while the Client cannot observe the Session. */
  readonly paused: boolean
  /** Keep the slot without showing or announcing the status: the Session stopped before its Turn closed. */
  readonly timing?: RequestTiming | undefined
  readonly compactingSince?: number | null | undefined
  readonly streaming?: boolean
  readonly holding?: boolean
  readonly t: ChatViewSlotProps['t']
}

/**
 * Show live elapsed time after the current Turn's content without announcing ticks.
 * @param props - Current Turn start time, pause state, and localized copy.
 * @returns the blue running indicator; mount while the Session is running, or holding its slot hidden until the
 * Turn's actions row replaces it.
 */
export const RunningStatus = memo(function RunningStatus({
  startTime, paused, timing, compactingSince, streaming, holding = false, t,
}: RunningStatusProps) {
  const [now, setNow] = useState(Date.now)
  const open = timing?.open
  const waiting = !streaming && open != null
  const phaseStart = compactingSince ?? timing?.preparingSince ?? (waiting ? open.since : undefined)
  const clock = phaseStart ?? startTime
  useEffect(() => {
    if (clock === undefined || paused || holding) return
    setNow(Date.now())
    const timer = setInterval(() => { setNow(Date.now()) }, LIVE_RUN_CLOCK_INTERVAL_MS)
    return () => { clearInterval(timer) }
  }, [clock, paused, holding])
  let phase: string | undefined
  if (compactingSince != null) phase = t('chat.compacting')
  else if (waiting && open.switched) phase = t('chat.switched')
  else if (phaseStart !== undefined && now - phaseStart >= 1000) {
    phase = waiting ? t('chat.waiting') : t('chat.preparing')
  }
  let label = startTime === undefined ? t('chat.deepDiving') : t('chat.deepDivingFor', {
    duration: formatRunDuration(Math.max(1000, now - startTime), t).map(part => part.text).join(''),
  })
  if (phase && phaseStart !== undefined) {
    const elapsed = now - phaseStart
    label = elapsed < 1000 ? phase : `${phase} · ${formatRunDuration(elapsed, t).map(part => part.text).join('')}`
  }
  return (
    <div className={css.running} data-chat-running data-holding={holding ? '' : undefined} aria-hidden={holding || undefined}>
      {holding ? null : (
        <span className={a11yCss.visuallyHidden} role="status" aria-live="polite" aria-atomic="true">{phase ?? t('chat.deepDiving')}</span>
      )}
      <span className={css.runningDivider} aria-hidden="true" />
      <span className={css.runningContent}>
        <RunningWhaleTail />
        <TextShimmer key={phase} active={!holding} className={css.runningText}>{label}</TextShimmer>
      </span>
    </div>
  )
})
